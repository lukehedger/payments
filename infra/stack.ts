import { Monitoring, Table } from '@payments/constructs';
import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import {
  AttributeType,
  ProjectionType,
  StreamViewType,
} from 'aws-cdk-lib/aws-dynamodb';
import { EventBus, Rule } from 'aws-cdk-lib/aws-events';
import { EventBus as EventBusTarget } from 'aws-cdk-lib/aws-events-targets';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import { PaymentEffects } from './payment-effects.ts';
import { PaymentsApi } from './payments-api.ts';

// A service in another account that calls the API and consumes the payment events.
export type ConsumingService = {
  readonly roleArn: string;
  readonly eventBusArn: string;
};

export type PaymentsStackProps = StackProps & {
  readonly acquirerBaseUrl: string;
  readonly orderService: ConsumingService;
  readonly financeService: ConsumingService;
};

export class PaymentsStack extends Stack {
  public constructor(scope: Construct, id: string, props: PaymentsStackProps) {
    super(scope, id, props);
    const table = this.createPaymentsTable();
    const bus = this.createPaymentEventsBus(props);
    const api = new PaymentsApi(this, 'Api', {
      table,
      notificationSecret: new Secret(this, 'NotificationSigningSecret', {
        secretName: 'payments/acquirer-notification-signing',
        description:
          'The shared secret that verifies the HMAC signature of each acquirer notification',
      }),
      orderServiceRoleArn: props.orderService.roleArn,
      financeServiceRoleArn: props.financeService.roleArn,
    });
    const effects = new PaymentEffects(this, 'Effects', {
      table,
      bus,
      acquirerApiKey: new Secret(this, 'AcquirerApiKeySecret', {
        secretName: 'payments/acquirer-api-key',
        description: 'The API key that authenticates each call to the acquirer',
      }),
      acquirerBaseUrl: props.acquirerBaseUrl,
    });
    const monitoring = new Monitoring(this, 'Monitoring', {
      name: 'payments',
      api: api.api.restApi,
      functions: [...api.functions, ...effects.functions],
      failureMetrics: effects.failureMetrics,
    });
    this.createOutputs(api, bus, monitoring);
  }

  private createPaymentsTable(): Table {
    return new Table(this, 'PaymentsTable', {
      tableName: 'payments',
      partitionKey: { name: 'PK', type: AttributeType.STRING },
      sortKey: { name: 'SK', type: AttributeType.STRING },
      timeToLiveAttribute: 'ttl',
      // The stream consumer reads the keys only and loads the events through the gate.
      dynamoStream: StreamViewType.KEYS_ONLY,
      deletionProtection: true,
      globalSecondaryIndexes: [
        {
          indexName: 'GSI1',
          partitionKey: { name: 'GSI1PK', type: AttributeType.STRING },
          sortKey: { name: 'GSI1SK', type: AttributeType.STRING },
          projectionType: ProjectionType.KEYS_ONLY,
        },
      ],
    });
  }

  private createPaymentEventsBus(props: PaymentsStackProps): EventBus {
    const bus = new EventBus(this, 'PaymentEventsBus', {
      eventBusName: 'payment-events',
      description:
        'Carries the versioned payment event contract to the order and finance services',
    });
    new Rule(this, 'PaymentEventsToConsumersRule', {
      ruleName: 'payment-events-to-consumers',
      description:
        'Forwards every payment event to the buses of the order and finance services',
      eventBus: bus,
      eventPattern: { source: ['payments'] },
      targets: [
        new EventBusTarget(
          EventBus.fromEventBusArn(
            this,
            'OrderServiceBus',
            props.orderService.eventBusArn,
          ),
        ),
        new EventBusTarget(
          EventBus.fromEventBusArn(
            this,
            'FinanceServiceBus',
            props.financeService.eventBusArn,
          ),
        ),
      ],
    });
    return bus;
  }

  private createOutputs(
    api: PaymentsApi,
    bus: EventBus,
    monitoring: Monitoring,
  ): void {
    new CfnOutput(this, 'ApiUrl', {
      description: 'The base URL of the payments API',
      value: api.api.restApi.url,
    });
    new CfnOutput(this, 'PaymentEventsBusArn', {
      description: 'The bus that publishes every payment event',
      value: bus.eventBusArn,
    });
    new CfnOutput(this, 'AlarmTopicArn', {
      description: 'The topic that each alarm notifies on ALARM and OK',
      value: monitoring.topic.topicArn,
    });
  }
}
