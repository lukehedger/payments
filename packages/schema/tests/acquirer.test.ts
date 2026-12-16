import { describe, expect, test } from 'bun:test';
import { acquirerNotificationSchema } from '../index.ts';

const parse = (notification: Record<string, unknown>) =>
  acquirerNotificationSchema.parse({ body: JSON.stringify(notification) });

const facts = { id: 'notification-1', occurredAt: '2026-03-01T10:00:00Z' };

describe('acquirer notification schema', () => {
  test('parses an approved authorisation into its command', () => {
    expect(
      parse({
        ...facts,
        type: 'authorisation.approved',
        merchantReference: 'payment-1',
        amount: 5_000,
        acquirerReference: 'acq-1',
        extra: 'dropped',
      }),
    ).toEqual({
      notificationId: 'notification-1',
      command: {
        type: 'confirm_authorisation',
        paymentId: 'payment-1',
        occurredAt: '2026-03-01T10:00:00.000Z',
        authorisedAmount: 5_000,
        acquirerReference: 'acq-1',
      },
    });
  });

  test('keeps the transfer reference of received funds for the gate to resolve', () => {
    expect(
      parse({
        ...facts,
        type: 'transfer.received',
        transferReference: 'REF1',
        amount: 5_000,
      }).command,
    ).toEqual({
      type: 'confirm_funds_received',
      transferReference: 'REF1',
      occurredAt: '2026-03-01T10:00:00.000Z',
      amount: 5_000,
    });
  });

  test('names the refund of a failed refund', () => {
    expect(
      parse({
        ...facts,
        type: 'refund.failed',
        merchantReference: 'payment-1',
        refundReference: 'refund-1',
        reason: 'card_closed',
      }).command,
    ).toMatchObject({
      type: 'fail_refund',
      refundId: 'refund-1',
      failureReason: 'card_closed',
    });
  });

  test('refuses a notification type it does not know', () => {
    const parsed = acquirerNotificationSchema.safeParse({
      body: JSON.stringify({ ...facts, type: 'chargeback.opened' }),
    });

    expect(parsed.success).toBe(false);
  });
});
