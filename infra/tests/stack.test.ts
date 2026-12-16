import { describe, expect, test } from 'bun:test';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { PaymentsStack, type PaymentsStackProps } from '../stack.ts';

const props: PaymentsStackProps = {
  acquirerBaseUrl: 'https://acquirer.example.com',
  orderService: {
    roleArn: 'arn:aws:iam::111111111111:role/order-service',
    eventBusArn: 'arn:aws:events:eu-west-2:111111111111:event-bus/orders',
  },
  financeService: {
    roleArn: 'arn:aws:iam::222222222222:role/finance-service',
    eventBusArn: 'arn:aws:events:eu-west-2:222222222222:event-bus/finance',
  },
};

// Skipping the bundling keeps the synth fast, and the asset hash then depends on nothing but the stack.
const synthesise = (account: string): Template => {
  const app = new App({ context: { 'aws:cdk:bundling-stacks': [] } });
  const stack = new PaymentsStack(app, 'PaymentsStack', {
    ...props,
    stackName: 'payments',
    env: { account, region: 'eu-west-2' },
  });
  return Template.fromStack(stack);
};

// CDK writes the account into each ARN and the asset bucket, and hashes the bucket into each version's logical ID.
// Only those copies are masked, so a name built from the account still differs.
const withoutArnAccount = (synthesised: Template, account: string): string =>
  JSON.stringify(synthesised.toJSON())
    .replaceAll(`:${account}:`, ':ACCOUNT:')
    .replaceAll(`-assets-${account}-`, '-assets-ACCOUNT-')
    .replaceAll(/(CurrentVersion[0-9A-F]{8})[0-9a-f]{32}/g, '$1');

const template = synthesise('333333333333');

const logicalIdOf = (type: string, properties: object): string => {
  const [id] = Object.keys(
    template.findResources(type, { Properties: properties }),
  );
  if (id === undefined) throw new Error(`No ${type} matches the properties`);
  return id;
};

const functionId = (functionName: string): string =>
  logicalIdOf('AWS::Lambda::Function', { FunctionName: functionName });

describe('the payments stack', () => {
  test('synthesises the same template in every account', () => {
    expect(withoutArnAccount(synthesise('444444444444'), '444444444444')).toBe(
      withoutArnAccount(synthesise('555555555555'), '555555555555'),
    );
  });

  test('keeps the payments table with its order index, stream and TTL', () => {
    template.hasResource('AWS::DynamoDB::GlobalTable', {
      DeletionPolicy: 'Retain',
      Properties: Match.objectLike({
        TableName: 'payments',
        Replicas: [Match.objectLike({ DeletionProtectionEnabled: true })],
        StreamSpecification: { StreamViewType: 'KEYS_ONLY' },
        TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
        GlobalSecondaryIndexes: [
          Match.objectLike({
            IndexName: 'GSI1',
            Projection: { ProjectionType: 'KEYS_ONLY' },
          }),
        ],
      }),
    });
  });

  test('admits the order service to every route and the finance service to the reads', () => {
    const [api] = Object.values(
      template.findResources('AWS::ApiGateway::RestApi'),
    );
    const statements: readonly { Principal: unknown; Resource: unknown }[] =
      api?.Properties.Policy.Statement ?? [];

    expect(statements).toContainEqual(
      expect.objectContaining({
        Principal: { AWS: props.financeService.roleArn },
        Resource: [
          'execute-api:/v1/GET/payments/*',
          'execute-api:/v1/GET/payments',
        ],
      }),
    );
    expect(statements).toContainEqual(
      expect.objectContaining({
        Principal: { AWS: props.orderService.roleArn },
        Resource: expect.arrayContaining([
          'execute-api:/v1/POST/payments',
          'execute-api:/v1/POST/payments/*/capture',
        ]),
      }),
    );
    expect(statements).toContainEqual(
      expect.objectContaining({
        Principal: { AWS: '*' },
        Resource: 'execute-api:/v1/POST/acquirer/notifications',
      }),
    );
  });

  test('leaves only the acquirer notification route open to unsigned requests', () => {
    const methods = Object.values(
      template.findResources('AWS::ApiGateway::Method'),
    );
    const open = methods.filter(
      (method) => method.Properties.AuthorizationType === 'NONE',
    );

    expect(methods).toHaveLength(7);
    expect(open).toHaveLength(1);
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'payments-receive-notification',
      Environment: {
        Variables: Match.objectLike({
          NOTIFICATION_SECRET_ID: Match.anyValue(),
        }),
      },
    });
  });

  test('makes each effect a durable function with an alias', () => {
    for (const name of [
      'payments-authorise-payment',
      'payments-capture-payment',
      'payments-void-authorisation',
      'payments-refund-payment',
      'payments-expire-payment',
    ]) {
      template.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: name,
        DurableConfig: Match.objectLike({ ExecutionTimeout: Match.anyValue() }),
      });
      template.hasResourceProperties('AWS::Lambda::Alias', {
        Name: 'live',
        FunctionName: { Ref: functionId(name) },
      });
    }
  });

  test('passes the acquirer settings to the functions that call the acquirer', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'payments-capture-payment',
      Environment: {
        Variables: Match.objectLike({
          ACQUIRER_BASE_URL: props.acquirerBaseUrl,
          ACQUIRER_API_KEY_SECRET_ID: {
            Ref: logicalIdOf('AWS::SecretsManager::Secret', {
              Name: 'payments/acquirer-api-key',
            }),
          },
        }),
      },
    });
  });

  test('starts the effects from inserted event items on the table stream', () => {
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      FunctionName: { Ref: functionId('payments-dispatch-payment-effects') },
      StartingPosition: 'TRIM_HORIZON',
      FilterCriteria: {
        Filters: [
          {
            Pattern: JSON.stringify({
              eventName: ['INSERT'],
              dynamodb: { Keys: { SK: { S: [{ prefix: 'EVENT#' }] } } },
            }),
          },
        ],
      },
    });
  });

  test('gives the dispatcher the alias of each durable function and lets it start them', () => {
    const aliasOf = (name: string): string =>
      logicalIdOf('AWS::Lambda::Alias', {
        FunctionName: { Ref: functionId(name) },
      });

    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'payments-dispatch-payment-effects',
      Environment: {
        Variables: Match.objectLike({
          CAPTURE_PAYMENT_FUNCTION: {
            Ref: aliasOf('payments-capture-payment'),
          },
          EXPIRE_PAYMENT_FUNCTION: { Ref: aliasOf('payments-expire-payment') },
          PAYMENT_EVENTS_BUS_NAME: Match.anyValue(),
        }),
      },
    });
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Action: 'events:PutEvents' }),
          Match.objectLike({
            Action: 'lambda:InvokeFunction',
            Resource: { Ref: aliasOf('payments-capture-payment') },
          }),
        ]),
      },
    });
  });

  test('forwards payment events to the order and finance buses', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      Name: 'payment-events-to-consumers',
      EventPattern: { source: ['payments'] },
      Targets: [
        Match.objectLike({ Arn: props.orderService.eventBusArn }),
        Match.objectLike({ Arn: props.financeService.eventBusArn }),
      ],
    });
  });

  test('alarms on the failed and timed-out executions of each durable function', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'payments-refund-payment-execution-failed',
      Namespace: 'AWS/Lambda',
      MetricName: 'DurableExecutionFailed',
      Threshold: 1,
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'payments-expire-payment-execution-timed-out',
      MetricName: 'DurableExecutionTimedOut',
    });
  });

  test('alarms on a failed assertion in every function', () => {
    const functions = template.findResources('AWS::Lambda::Function', {
      Properties: { FunctionName: Match.stringLikeRegexp('^payments-') },
    });

    expect(Object.keys(functions)).toHaveLength(13);
    for (const fn of Object.values(functions)) {
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: `${fn.Properties.FunctionName}-assertion-failed`,
      });
    }
  });
});
