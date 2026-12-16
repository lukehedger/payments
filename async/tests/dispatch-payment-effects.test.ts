import { describe, expect, test } from 'bun:test';
import type { DurableStart, OutgoingEvent } from '@payments/effects';
import type { PaymentEffects } from '@payments/gate';
import type { Context, DynamoDBRecord, DynamoDBStreamEvent } from 'aws-lambda';
import { makeHandler } from '../payment-events/dispatch-payment-effects.ts';
import { ignoreContext } from './steps.ts';

const record = (
  eventName: 'INSERT' | 'MODIFY',
  SK: string,
): DynamoDBRecord => ({
  eventName,
  dynamodb: { Keys: { PK: { S: 'PAYMENT#payment-1' }, SK: { S: SK } } },
});
const streamEvent = (records: DynamoDBRecord[]): DynamoDBStreamEvent => ({
  Records: records,
});
// The handler never reads the Lambda context.
const lambdaContext = {} as Context;

const functionOf = {
  'authorise-payment': 'authorise:live',
  'capture-payment': 'capture:live',
  'void-authorisation': 'void:live',
  'refund-payment': 'refund:live',
  'expire-payment': 'expire:live',
};

const published: PaymentEffects['published'] = {
  detailType: 'payment.authorised',
  detail: {
    schemaVersion: 1,
    eventId: 'payment-1:2',
    occurredAt: '2026-03-01T10:00:00.000Z',
    paymentId: 'payment-1',
    orderId: 'order-1',
    method: 'card',
    currency: 'GBP',
    amount: 5_000,
    authorisedAmount: 5_000,
    capturedAmount: 0,
    refundedAmount: 0,
  },
};

describe('dispatch payment effects', () => {
  test('starts each durable effect and publishes the event of each inserted item', async () => {
    const started: DurableStart[] = [];
    const sent: OutgoingEvent[] = [];
    const effectsBySequence: Readonly<Record<number, PaymentEffects>> = {
      1: {
        durableEffects: [
          {
            name: 'expire-payment',
            input: {
              paymentId: 'payment-1',
              expiresAt: '2026-03-08T10:00:00.000Z',
            },
          },
        ],
        published: undefined,
      },
      2: { durableEffects: [], published },
    };
    const handler = makeHandler({
      payments: {
        readEffects: async (_paymentId, sequence) => {
          const effects = effectsBySequence[sequence];
          if (effects === undefined)
            throw new Error(`No effects for ${sequence}`);
          return effects;
        },
      },
      startDurableExecution: async (start) => void started.push(start),
      publish: async (event) => void sent.push(event),
      functionOf,
      record: ignoreContext,
    });

    await handler(
      streamEvent([
        record('INSERT', 'EVENT#0000000001'),
        record('MODIFY', 'EVENT#0000000001'),
        record('INSERT', 'EVENT#0000000002'),
      ]),
      lambdaContext,
    );

    expect(started).toEqual([
      {
        functionName: 'expire:live',
        executionName: 'payment-1-1',
        input: {
          paymentId: 'payment-1',
          expiresAt: '2026-03-08T10:00:00.000Z',
        },
      },
    ]);
    expect(sent).toEqual([published]);
  });
});
