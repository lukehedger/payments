import { describe, expect, test } from 'bun:test';
import { makeHandler as makeAuthorise } from '../acquirer/authorise-payment.ts';
import { makeHandler as makeCapture } from '../acquirer/capture-payment.ts';
import { makeHandler as makeRefund } from '../acquirer/refund-payment.ts';
import { makeHandler as makeVoid } from '../acquirer/void-authorisation.ts';
import {
  EXECUTION,
  fakePayments,
  fakeSteps,
  ignoreContext,
  NOW,
} from './steps.ts';

const authorisation = {
  paymentId: 'payment-1',
  amount: 5_000,
  currency: 'GBP',
  cardToken: 'tok-1',
};

describe('acquirer durable functions', () => {
  test('wait for the notification when an authorisation is pending', async () => {
    const payments = fakePayments();
    const steps = fakeSteps();

    await makeAuthorise({
      acquirer: { authorise: async () => ({ status: 'pending' }) },
      payments,
      clock: () => NOW,
      record: ignoreContext,
    })(authorisation, steps);

    expect(steps.log).toEqual(['request-authorisation']);
    expect(payments.sent).toEqual([]);
  });

  test('record a declined authorisation with the execution as the idempotency key', async () => {
    const payments = fakePayments();

    await makeAuthorise({
      acquirer: {
        authorise: async () => ({
          status: 'declined',
          reason: 'insufficient_funds',
        }),
      },
      payments,
      clock: () => NOW,
      record: ignoreContext,
    })(authorisation, fakeSteps());

    expect(payments.sent).toEqual([
      {
        command: {
          type: 'decline_authorisation',
          paymentId: 'payment-1',
          occurredAt: NOW.toISOString(),
          declineReason: 'insufficient_funds',
        },
        key: EXECUTION,
      },
    ]);
  });

  test.each([
    [
      { status: 'captured', amount: 4_000 } as const,
      { type: 'confirm_capture', amount: 4_000 },
    ],
    [
      { status: 'failed', reason: 'expired_card' } as const,
      { type: 'fail_capture', captureFailureReason: 'expired_card' },
    ],
  ])('record the capture result %p', async (response, command) => {
    const payments = fakePayments();

    await makeCapture({
      acquirer: { capture: async () => response },
      payments,
      clock: () => NOW,
      record: ignoreContext,
    })({ paymentId: 'payment-1', amount: 4_000, currency: 'GBP' }, fakeSteps());

    expect(payments.sent[0]?.command).toMatchObject(command);
  });

  test('record a refund the acquirer refused', async () => {
    const payments = fakePayments();

    await makeRefund({
      acquirer: {
        refund: async () => ({ status: 'failed', reason: 'card_closed' }),
      },
      payments,
      clock: () => NOW,
      record: ignoreContext,
    })(
      {
        paymentId: 'payment-1',
        refundId: 'refund-1',
        amount: 1_000,
        currency: 'GBP',
      },
      fakeSteps(),
    );

    expect(payments.sent[0]?.command).toMatchObject({
      type: 'fail_refund',
      refundId: 'refund-1',
    });
  });

  test('void an authorisation in a step', async () => {
    const voided: string[] = [];
    const steps = fakeSteps();

    await makeVoid({
      acquirer: {
        voidAuthorisation: async ({ paymentId }) => void voided.push(paymentId),
      },
      record: ignoreContext,
    })({ paymentId: 'payment-1' }, steps);

    expect(voided).toEqual(['payment-1']);
    expect(steps.log).toEqual(['void-authorisation']);
  });

  test('refuse an input that fails its schema before calling the acquirer', async () => {
    const steps = fakeSteps();

    const run = makeVoid({
      acquirer: { voidAuthorisation: async () => undefined },
      record: ignoreContext,
    })({ payment: 'payment-1' }, steps);

    await expect(run).rejects.toThrow('Request failed validation');
    expect(steps.log).toEqual([]);
  });
});
