import {
  Api,
  type ApiRoute,
  type HttpMethod,
  LambdaFunction,
  type Table,
} from '@payments/constructs';
import { Duration } from 'aws-cdk-lib';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { handlerEntry } from './handler-entry.ts';

export type PaymentsApiProps = {
  readonly table: Table;
  readonly notificationSecret: ISecret;
  readonly orderServiceRoleArn: string;
  readonly financeServiceRoleArn: string;
};

type Operation = {
  readonly id: string;
  readonly functionName: string;
  readonly description: string;
  readonly handler: string;
  readonly method: HttpMethod;
  readonly path: string;
  // A read never changes state, so its function only reads the table.
  readonly access: 'read' | 'write';
};

// ARCHITECTURE.md lists the synchronous operations.
const OPERATIONS: readonly Operation[] = [
  {
    id: 'InitiatePaymentFunction',
    functionName: 'payments-initiate-payment',
    description: 'Starts a card or bank-transfer payment for an order',
    handler: 'api/payments/initiate-payment.ts',
    method: 'POST',
    path: '/payments',
    access: 'write',
  },
  {
    id: 'RequestCaptureFunction',
    functionName: 'payments-request-capture',
    description:
      'Asks for the authorised amount of a card payment to be captured',
    handler: 'api/payments/request-capture.ts',
    method: 'POST',
    path: '/payments/{paymentId}/capture',
    access: 'write',
  },
  {
    id: 'CancelPaymentFunction',
    functionName: 'payments-cancel-payment',
    description: 'Cancels a payment before its capture',
    handler: 'api/payments/cancel-payment.ts',
    method: 'POST',
    path: '/payments/{paymentId}/cancel',
    access: 'write',
  },
  {
    id: 'RequestRefundFunction',
    functionName: 'payments-request-refund',
    description: 'Asks for part or all of a captured payment to be returned',
    handler: 'api/payments/request-refund.ts',
    method: 'POST',
    path: '/payments/{paymentId}/refunds',
    access: 'write',
  },
  {
    id: 'ReadPaymentFunction',
    functionName: 'payments-read-payment',
    description: 'Answers the current state of one payment',
    handler: 'api/payments/read-payment.ts',
    method: 'GET',
    path: '/payments/{paymentId}',
    access: 'read',
  },
  {
    id: 'ListOrderPaymentsFunction',
    functionName: 'payments-list-order-payments',
    description: 'Answers the payments of one order',
    handler: 'api/payments/list-order-payments.ts',
    method: 'GET',
    path: '/payments',
    access: 'read',
  },
];

// The REST API that the order and finance services call and the acquirer notifies.
export class PaymentsApi extends Construct {
  public readonly api: Api;
  public readonly functions: LambdaFunction[] = [];

  public constructor(scope: Construct, id: string, props: PaymentsApiProps) {
    super(scope, id);
    const operationRoutes = OPERATIONS.map((operation): ApiRoute => {
      const handler = this.createHandler(props, operation);
      if (operation.access === 'write') props.table.grantReadWriteData(handler);
      else props.table.grantReadData(handler);
      return { method: operation.method, path: operation.path, handler };
    });
    const notificationRoute = this.createNotificationRoute(props);

    this.api = new Api(this, 'PaymentsApi', {
      restApiName: 'payments-api',
      description:
        'Takes payment commands and reads from the order and finance services, and notifications from the acquirer',
      authoriser: {
        callers: [
          {
            principalArn: props.orderServiceRoleArn,
            methods: ['GET', 'POST'],
          },
          { principalArn: props.financeServiceRoleArn, methods: ['GET'] },
        ],
      },
      routes: [...operationRoutes, notificationRoute],
    });
  }

  // The handler verifies the HMAC signature, because API Gateway never passes the body to an authoriser.
  private createNotificationRoute(props: PaymentsApiProps): ApiRoute {
    const handler = this.createHandler(props, {
      id: 'ReceiveNotificationFunction',
      functionName: 'payments-receive-notification',
      description:
        'Turns each signed acquirer notification into a payment command',
      handler: 'api/acquirer/receive-notification.ts',
    });
    handler.addEnvironment(
      'NOTIFICATION_SECRET_ID',
      props.notificationSecret.secretArn,
    );
    props.notificationSecret.grantRead(handler);
    props.table.grantReadWriteData(handler);

    return {
      method: 'POST',
      path: '/acquirer/notifications',
      handler,
      public: true,
    };
  }

  private createHandler(
    props: PaymentsApiProps,
    operation: Pick<
      Operation,
      'id' | 'functionName' | 'description' | 'handler'
    >,
  ): LambdaFunction {
    const fn = new LambdaFunction(this, operation.id, {
      functionName: operation.functionName,
      description: operation.description,
      entry: handlerEntry(operation.handler),
      memorySize: 1024,
      timeout: Duration.seconds(10),
      environment: { PAYMENTS_TABLE_NAME: props.table.tableName },
    });
    this.functions.push(fn);
    return fn;
  }
}
