import type { Payments } from '@payments/gate';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';

export const apiEvent = (
  request: Partial<APIGatewayProxyEvent>,
): APIGatewayProxyEvent => ({
  body: null,
  headers: {},
  multiValueHeaders: {},
  httpMethod: 'POST',
  isBase64Encoded: false,
  path: '/payments',
  pathParameters: null,
  queryStringParameters: null,
  multiValueQueryStringParameters: null,
  stageVariables: null,
  requestContext: {} as APIGatewayProxyEvent['requestContext'],
  resource: '/payments',
  ...request,
});

// The handlers never read the Lambda context or the request context, so the fakes leave them empty.
export const lambdaContext = {} as Context;

type PaymentState = Awaited<ReturnType<Payments['read']>>;

export const NOW = new Date('2026-03-01T10:00:00.000Z');

export const cardState: PaymentState = {
  context: {
    paymentId: 'payment-1',
    orderId: 'order-1',
    amount: 5_000,
    currency: 'GBP',
    method: 'card',
    cardToken: 'card-token-1',
    initiatedAt: '2026-03-01T10:00:00.000Z',
    expiresAt: '2026-03-08T10:00:00.000Z',
  },
  status: 'authorised',
  authorisedAmount: 5_000,
  capturedAmount: 0,
  refunds: [],
  acquirerReference: 'acq-1',
  declineReason: undefined,
  captureFailureReason: undefined,
};

export const idempotent = { 'Idempotency-Key': 'key-1' };

export const ignoreContext = (): void => undefined;
