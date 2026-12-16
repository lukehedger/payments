import {
  createDurableStarter,
  createEventPublisher,
  type PublishEvent,
  type StartDurableExecution,
} from '@payments/effects';
import type { DurableEffectName, Payments } from '@payments/gate';
import {
  paymentEventStreamSchema,
  publishedPaymentEventSchema,
} from '@payments/schema';
import { instrument, type LambdaHandler } from '@payments/telemetry';
import type { DynamoDBStreamEvent } from 'aws-lambda';
import {
  connectPaymentsFromEnvironment,
  onFirstInvocation,
  parseInput,
  requireEnvironment,
} from '../runtime.ts';
import {
  type RecordEffectContext,
  recordEffectContext,
  telemetry,
} from '../telemetry.ts';

export type DispatchPaymentEffectsDeps = {
  readonly payments: Pick<Payments, 'readEffects'>;
  readonly startDurableExecution: StartDurableExecution;
  readonly publish: PublishEvent;
  readonly functionOf: Readonly<Record<DurableEffectName, string>>;
  readonly record: RecordEffectContext;
};

// Records run one after another, so the effects of one payment start in the order of its events.
export const makeHandler =
  (
    deps: DispatchPaymentEffectsDeps,
  ): LambdaHandler<DynamoDBStreamEvent, void> =>
  async (event) => {
    const records = parseInput(paymentEventStreamSchema, event);
    deps.record({ records: records.length });

    for (const { paymentId, sequence } of records) {
      const effects = await deps.payments.readEffects(paymentId, sequence);
      // A redelivered record starts the same named executions again, which Lambda treats as a repeat.
      await Promise.all(
        effects.durableEffects.map((effect) =>
          deps.startDurableExecution({
            functionName: deps.functionOf[effect.name],
            executionName: `${paymentId}-${sequence}`,
            input: effect.input,
          }),
        ),
      );
      if (effects.published !== undefined) {
        await deps.publish(
          publishedPaymentEventSchema.parse(effects.published),
        );
      }
    }
  };

export const handler = instrument(
  telemetry,
  onFirstInvocation(() =>
    makeHandler({
      payments: connectPaymentsFromEnvironment(),
      startDurableExecution: createDurableStarter(),
      publish: createEventPublisher({
        busName: requireEnvironment('PAYMENT_EVENTS_BUS_NAME'),
        source: 'payments',
      }),
      functionOf: {
        'authorise-payment': requireEnvironment('AUTHORISE_PAYMENT_FUNCTION'),
        'capture-payment': requireEnvironment('CAPTURE_PAYMENT_FUNCTION'),
        'void-authorisation': requireEnvironment('VOID_AUTHORISATION_FUNCTION'),
        'refund-payment': requireEnvironment('REFUND_PAYMENT_FUNCTION'),
        'expire-payment': requireEnvironment('EXPIRE_PAYMENT_FUNCTION'),
      },
      record: recordEffectContext,
    }),
  ),
  { route: 'dispatch-payment-effects' },
);
