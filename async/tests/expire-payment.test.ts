import { describe, expect, test } from 'bun:test';
import { DecisionRejectedError } from '@payments/errors';
import { makeHandler } from '../payments/expire-payment.ts';
import { fakePayments, fakeSteps, ignoreContext, NOW } from './steps.ts';

const input = { paymentId: 'payment-1', expiresAt: '2026-03-01T10:01:00.000Z' };

describe('expire payment', () => {
  test('waits until just past the expiry, then expires the payment', async () => {
    const payments = fakePayments();
    const steps = fakeSteps();
    const clock = { now: NOW };

    await makeHandler({
      payments: {
        execute: (command, key) => {
          clock.now = new Date('2026-03-01T10:01:01.000Z');
          return payments.execute(command, key);
        },
      },
      clock: () => clock.now,
      record: ignoreContext,
    })(input, steps);

    expect(steps.log).toEqual(['time-to-expiry', 'until-expiry', 'expire']);
    expect(steps.waits).toEqual([{ seconds: 61 }]);
    expect(payments.sent[0]?.command.type).toBe('expire_payment');
  });

  test('ends quietly when the payment has moved on', async () => {
    const payments = fakePayments(async () => {
      throw new DecisionRejectedError(
        'transition-not-allowed',
        'expire_payment failed: the payment is captured',
      );
    });

    const run = makeHandler({
      payments,
      clock: () => NOW,
      record: ignoreContext,
    })(input, fakeSteps());

    expect(await run).toBeUndefined();
  });

  test('fails the step when the expiry has not been reached, so it retries', async () => {
    const payments = fakePayments(async () => {
      throw new DecisionRejectedError('expiry-not-reached', 'Expiry failed');
    });

    const run = makeHandler({
      payments,
      clock: () => NOW,
      record: ignoreContext,
    })(input, fakeSteps());

    await expect(run).rejects.toBeInstanceOf(DecisionRejectedError);
  });
});
