import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { AuthenticationError } from '@payments/errors';
import type { AcquirerNotification } from '@payments/gate';
import { makeHandler } from '../acquirer/receive-notification.ts';
import {
  apiEvent,
  cardState,
  ignoreContext,
  lambdaContext,
} from './requests.ts';

const body = JSON.stringify({
  id: 'notification-1',
  type: 'settlement.paid',
  occurredAt: '2026-03-05T10:00:00Z',
  merchantReference: 'payment-1',
});
const signature = createHmac('sha256', 'secret').update(body).digest('hex');

const setUp = () => {
  const recorded: AcquirerNotification[] = [];
  const handler = makeHandler({
    payments: {
      recordNotification: async (notification) => {
        recorded.push(notification);
        return { state: { ...cardState, status: 'settled' }, events: [] };
      },
    },
    signingSecret: async () => 'secret',
    record: ignoreContext,
  });

  return { handler, recorded };
};

describe('receive notification', () => {
  test('records a signed notification as a command and answers 200', async () => {
    const { handler, recorded } = setUp();

    const result = await handler(
      apiEvent({ body, headers: { 'Acquirer-Signature': signature } }),
      lambdaContext,
    );

    expect(result.statusCode).toBe(200);
    expect(recorded).toEqual([
      {
        notificationId: 'notification-1',
        command: {
          type: 'confirm_settlement',
          paymentId: 'payment-1',
          occurredAt: '2026-03-05T10:00:00.000Z',
        },
      },
    ]);
  });

  test('refuses a notification with a wrong signature before it parses it', async () => {
    const { handler, recorded } = setUp();

    const result = handler(
      apiEvent({ body, headers: { 'Acquirer-Signature': '00' } }),
      lambdaContext,
    );

    await expect(result).rejects.toBeInstanceOf(AuthenticationError);
    expect(recorded).toEqual([]);
  });
});
