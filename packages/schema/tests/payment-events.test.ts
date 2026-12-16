import { describe, expect, test } from 'bun:test';
import { AssertionError } from '@payments/core';
import {
  parsePaymentEvent,
  paymentEventStreamSchema,
  toPaymentView,
} from '../index.ts';

const context = {
  paymentId: 'payment-1',
  orderId: 'order-1',
  amount: 5_000,
  currency: 'GBP',
  method: 'bank_transfer',
  transferReference: 'REF1',
  initiatedAt: '2026-03-01T10:00:00.000Z',
  expiresAt: '2026-03-15T10:00:00.000Z',
} as const;

describe('stored state schemas', () => {
  test('parse a stored event', () => {
    expect(parsePaymentEvent({ type: 'payment_initiated', context })).toEqual({
      type: 'payment_initiated',
      context,
    });
  });

  test('fail an assertion on a corrupt stored event', () => {
    expect(() => parsePaymentEvent({ type: 'payment_initiated' })).toThrow(
      AssertionError,
    );
  });

  test('keep only the inserted event items of a stream batch', () => {
    const record = (eventName: string, PK: string, SK: string) => ({
      eventName,
      dynamodb: { Keys: { PK: { S: PK }, SK: { S: SK } } },
    });

    expect(
      paymentEventStreamSchema.parse({
        Records: [
          record('INSERT', 'PAYMENT#payment-1', 'EVENT#0000000002'),
          record('INSERT', 'TRANSFER#REF1', 'TRANSFER#REF1'),
          record('REMOVE', 'PAYMENT#payment-1', 'EVENT#0000000001'),
        ],
      }),
    ).toEqual([{ paymentId: 'payment-1', sequence: 2 }]);
  });

  test('present a payment without its card token', () => {
    const view = toPaymentView({
      context,
      status: 'captured',
      authorisedAmount: 0,
      capturedAmount: 5_000,
      refunds: [
        {
          refundId: 'refund-1',
          amount: 1_000,
          status: 'confirmed',
          failureReason: undefined,
        },
        {
          refundId: 'refund-2',
          amount: 500,
          status: 'requested',
          failureReason: undefined,
        },
      ],
      acquirerReference: undefined,
      declineReason: undefined,
      captureFailureReason: undefined,
    });

    expect(view).toMatchObject({
      paymentId: 'payment-1',
      status: 'captured',
      transferReference: 'REF1',
      refundedAmount: 1_000,
    });
  });
});
