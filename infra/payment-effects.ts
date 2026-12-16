import {
  type FailureMetric,
  LambdaFunction,
  type LambdaFunctionProps,
  type Table,
} from '@payments/constructs';
import { Duration } from 'aws-cdk-lib';
import { Metric } from 'aws-cdk-lib/aws-cloudwatch';
import type { IEventBus } from 'aws-cdk-lib/aws-events';
import {
  type Alias,
  FilterCriteria,
  FilterRule,
  StartingPosition,
} from 'aws-cdk-lib/aws-lambda';
import { DynamoEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { handlerEntry } from './handler-entry.ts';

export type PaymentEffectsProps = {
  readonly table: Table;
  readonly bus: IEventBus;
  readonly acquirerApiKey: ISecret;
  readonly acquirerBaseUrl: string;
};

type DurableEffect = {
  // The environment variable that names the function for the dispatcher.
  readonly variable: string;
  readonly fn: LambdaFunction;
  readonly alias: Alias;
};

type EffectFunction = Pick<
  LambdaFunctionProps,
  'functionName' | 'description' | 'entry'
>;

// The expiry waits up to 14 days, which DOMAIN.md sets for a bank transfer.
const EXPIRY_EXECUTION_TIMEOUT = Duration.days(15);
const ACQUIRER_EXECUTION_TIMEOUT = Duration.days(1);

// The table stream consumer and the durable functions that run the effects of each payment event.
export class PaymentEffects extends Construct {
  public readonly functions: LambdaFunction[] = [];
  public readonly failureMetrics: FailureMetric[] = [];

  public constructor(scope: Construct, id: string, props: PaymentEffectsProps) {
    super(scope, id);
    const effects = [
      this.createAcquirerEffect(
        props,
        'AUTHORISE_PAYMENT_FUNCTION',
        'AuthorisePaymentFunction',
        {
          functionName: 'payments-authorise-payment',
          description:
            'Requests the authorisation of a card payment from the acquirer',
          entry: handlerEntry('async/acquirer/authorise-payment.ts'),
        },
      ),
      this.createAcquirerEffect(
        props,
        'CAPTURE_PAYMENT_FUNCTION',
        'CapturePaymentFunction',
        {
          functionName: 'payments-capture-payment',
          description:
            'Requests the capture of an authorised card payment from the acquirer',
          entry: handlerEntry('async/acquirer/capture-payment.ts'),
        },
      ),
      this.createAcquirerEffect(
        props,
        'VOID_AUTHORISATION_FUNCTION',
        'VoidAuthorisationFunction',
        {
          functionName: 'payments-void-authorisation',
          description:
            'Releases the authorisation of a cancelled card payment at the acquirer',
          entry: handlerEntry('async/acquirer/void-authorisation.ts'),
        },
      ),
      this.createAcquirerEffect(
        props,
        'REFUND_PAYMENT_FUNCTION',
        'RefundPaymentFunction',
        {
          functionName: 'payments-refund-payment',
          description:
            'Requests a refund of a captured payment from the acquirer',
          entry: handlerEntry('async/acquirer/refund-payment.ts'),
        },
      ),
      this.createDurableEffect(
        props,
        'EXPIRE_PAYMENT_FUNCTION',
        'ExpirePaymentFunction',
        {
          functionName: 'payments-expire-payment',
          description:
            'Waits until the expiry of a payment, then expires it if nothing captured it',
          entry: handlerEntry('async/payments/expire-payment.ts'),
        },
        EXPIRY_EXECUTION_TIMEOUT,
      ),
    ];
    this.createEffectDispatcher(props, effects);
  }

  private createAcquirerEffect(
    props: PaymentEffectsProps,
    variable: string,
    id: string,
    effect: EffectFunction,
  ): DurableEffect {
    const created = this.createDurableEffect(
      props,
      variable,
      id,
      effect,
      ACQUIRER_EXECUTION_TIMEOUT,
      {
        ACQUIRER_BASE_URL: props.acquirerBaseUrl,
        ACQUIRER_API_KEY_SECRET_ID: props.acquirerApiKey.secretArn,
      },
    );
    props.acquirerApiKey.grantRead(created.fn);
    return created;
  }

  private createDurableEffect(
    props: PaymentEffectsProps,
    variable: string,
    id: string,
    effect: EffectFunction,
    executionTimeout: Duration,
    environment: Readonly<Record<string, string>> = {},
  ): DurableEffect {
    const fn = this.createFunction(props, id, {
      ...effect,
      memorySize: 512,
      timeout: Duration.seconds(30),
      environment,
      durableConfig: { executionTimeout },
    });
    props.table.grantReadWriteData(fn);
    this.failureMetrics.push(...durableFailureMetrics(fn));
    // A durable function runs a published version, so the dispatcher starts it through an alias.
    return { variable, fn, alias: fn.addAlias('live') };
  }

  private createEffectDispatcher(
    props: PaymentEffectsProps,
    effects: readonly DurableEffect[],
  ): void {
    const dispatcher = this.createFunction(
      props,
      'DispatchPaymentEffectsFunction',
      {
        functionName: 'payments-dispatch-payment-effects',
        description:
          'Starts the durable effects of each appended payment event and publishes the event',
        entry: handlerEntry('async/payment-events/dispatch-payment-effects.ts'),
        memorySize: 512,
        timeout: Duration.seconds(30),
        environment: {
          PAYMENT_EVENTS_BUS_NAME: props.bus.eventBusName,
          ...Object.fromEntries(
            effects.map(({ variable, alias }) => [variable, alias.functionArn]),
          ),
        },
      },
    );
    props.table.grantReadData(dispatcher);
    props.bus.grantPutEventsTo(dispatcher);
    for (const { alias } of effects) alias.grantInvoke(dispatcher);

    // Only an insert of an event item starts effects, so the filter drops the lookup and idempotency items.
    dispatcher.addEventSource(
      new DynamoEventSource(props.table, {
        startingPosition: StartingPosition.TRIM_HORIZON,
        batchSize: 10,
        filters: [
          FilterCriteria.filter({
            eventName: FilterRule.isEqual('INSERT'),
            dynamodb: { Keys: { SK: { S: FilterRule.beginsWith('EVENT#') } } },
          }),
        ],
      }),
    );
  }

  private createFunction(
    props: PaymentEffectsProps,
    id: string,
    functionProps: LambdaFunctionProps,
  ): LambdaFunction {
    const fn = new LambdaFunction(this, id, {
      ...functionProps,
      environment: {
        PAYMENTS_TABLE_NAME: props.table.tableName,
        ...functionProps.environment,
      },
    });
    this.functions.push(fn);
    return fn;
  }
}

// A durable execution that exhausts its retries records FAILED instead of throwing, so no Lambda error shows it.
const durableFailureMetrics = (fn: LambdaFunction): FailureMetric[] => {
  const metricOf = (metricName: string): Metric =>
    new Metric({
      namespace: 'AWS/Lambda',
      metricName,
      dimensionsMap: { FunctionName: fn.functionName },
      statistic: 'Sum',
      period: Duration.minutes(1),
    });

  return [
    {
      alarmName: `${fn.name}-execution-failed`,
      description: `A durable execution of ${fn.name} failed after its retries`,
      metric: metricOf('DurableExecutionFailed'),
    },
    {
      alarmName: `${fn.name}-execution-timed-out`,
      description: `A durable execution of ${fn.name} ran past its execution timeout`,
      metric: metricOf('DurableExecutionTimedOut'),
    },
  ];
};
