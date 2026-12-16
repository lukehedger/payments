import { describe, expect, test } from 'bun:test';
import type { LaterPaymentCommand } from '@payments/gate';
import { makeHandler as makeCancel } from '../payments/cancel-payment.ts';
import { makeHandler as makeInitiate } from '../payments/initiate-payment.ts';
import { makeHandler as makeList } from '../payments/list-order-payments.ts';
import { makeHandler as makeRead } from '../payments/read-payment.ts';
import { makeHandler as makeCapture } from '../payments/request-capture.ts';
import { makeHandler as makeRefund } from '../payments/request-refund.ts';
import {
  apiEvent,
  cardState,
  idempotent,
  ignoreContext,
  lambdaContext,
  NOW,
} from './requests.ts';

const bodyOf = (body: string) => JSON.parse(body) as unknown;

describe('payment handlers', () => {
  test('initiate a bank transfer and answer its transfer reference', async () => {
    const handler = makeInitiate({
      payments: {
        initiate: async (request) => ({
          state: {
            ...cardState,
            status: 'awaiting_funds',
            context: {
              ...cardState.context,
              method: 'bank_transfer',
              transferReference: 'REF1',
              amount: request.amount,
            },
          },
          events: [],
        }),
      },
      record: ignoreContext,
    });

    const result = await handler(
      apiEvent({
        headers: idempotent,
        body: '{"method":"bank_transfer","orderId":"order-1","amount":5000,"currency":"GBP"}',
      }),
      lambdaContext,
    );

    expect(result.statusCode).toBe(202);
    expect(bodyOf(result.body)).toEqual({
      paymentId: 'payment-1',
      status: 'awaiting_funds',
      transferReference: 'REF1',
    });
  });

  test('send a capture to the gate with the idempotency key and the time', async () => {
    const sent: { command?: LaterPaymentCommand; key?: string } = {};
    const handler = makeCapture({
      payments: {
        execute: async (command, key) => {
          Object.assign(sent, { command, key });
          return { state: { ...cardState, status: 'capturing' }, events: [] };
        },
      },
      clock: () => NOW,
      record: ignoreContext,
    });

    const result = await handler(
      apiEvent({
        pathParameters: { paymentId: 'payment-1' },
        headers: idempotent,
        body: '{"amount":4000}',
      }),
      lambdaContext,
    );

    expect(result.statusCode).toBe(202);
    expect(sent).toEqual({
      command: {
        type: 'request_capture',
        paymentId: 'payment-1',
        occurredAt: NOW.toISOString(),
        amount: 4_000,
      },
      key: 'key-1',
    });
  });

  test('cancel a payment with no body', async () => {
    const handler = makeCancel({
      payments: {
        execute: async (command) => {
          expect(command.type).toBe('cancel_payment');
          return { state: { ...cardState, status: 'cancelled' }, events: [] };
        },
      },
      clock: () => NOW,
      record: ignoreContext,
    });

    const result = await handler(
      apiEvent({
        pathParameters: { paymentId: 'payment-1' },
        headers: idempotent,
      }),
      lambdaContext,
    );

    expect(bodyOf(result.body)).toEqual({
      paymentId: 'payment-1',
      status: 'cancelled',
    });
  });

  test('answer a repeated refund with the refund the first request created', async () => {
    const handler = makeRefund({
      payments: {
        execute: async () => ({
          state: { ...cardState, status: 'captured' },
          events: [
            {
              type: 'refund_requested',
              occurredAt: NOW.toISOString(),
              refundId: 'refund-first',
              amount: 1_000,
            },
          ],
        }),
      },
      clock: () => NOW,
      generateRefundId: () => 'refund-repeat',
      record: ignoreContext,
    });

    const result = await handler(
      apiEvent({
        pathParameters: { paymentId: 'payment-1' },
        headers: idempotent,
        body: '{"amount":1000}',
      }),
      lambdaContext,
    );

    expect(bodyOf(result.body)).toMatchObject({ refundId: 'refund-first' });
  });

  test('read a payment as its view', async () => {
    const handler = makeRead({
      payments: { read: async () => cardState },
      record: ignoreContext,
    });

    const result = await handler(
      apiEvent({
        httpMethod: 'GET',
        pathParameters: { paymentId: 'payment-1' },
      }),
      lambdaContext,
    );

    expect(result.statusCode).toBe(200);
    expect(bodyOf(result.body)).toMatchObject({
      paymentId: 'payment-1',
      status: 'authorised',
    });
    expect(result.body).not.toContain('card-token-1');
  });

  test('list the payments of an order', async () => {
    const handler = makeList({
      payments: { listForOrder: async () => [cardState] },
      record: ignoreContext,
    });

    const result = await handler(
      apiEvent({
        httpMethod: 'GET',
        queryStringParameters: { orderId: 'order-1' },
      }),
      lambdaContext,
    );

    expect(bodyOf(result.body)).toMatchObject({
      payments: [{ paymentId: 'payment-1' }],
    });
  });
});
