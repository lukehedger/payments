import { describe, expect, test } from 'bun:test';
import {
  type CardPaymentContext,
  evolve,
  type PaymentEvent,
  type PaymentState,
} from '@payments/core';
import { effectsOf } from '../payment-effects.ts';

const card: CardPaymentContext = {
  paymentId: 'payment-1',
  orderId: 'order-1',
  amount: 5_000,
  currency: 'GBP',
  method: 'card',
  cardToken: 'card-token-1',
  initiatedAt: '2026-03-01T10:00:00.000Z',
  expiresAt: '2026-03-08T10:00:00.000Z',
};
const occurredAt = '2026-03-02T10:00:00.000Z';

const project = (events: readonly PaymentEvent[]): PaymentState => {
  const state = events.reduce<PaymentState | undefined>(evolve, undefined);
  if (state === undefined) throw new Error('No events to project');
  return state;
};

const initiated: PaymentEvent = { type: 'payment_initiated', context: card };
const authorised: PaymentEvent = {
  type: 'authorisation_confirmed',
  occurredAt,
  authorisedAmount: 5_000,
  acquirerReference: 'acq-1',
};
const captureRequested: PaymentEvent = {
  type: 'capture_requested',
  occurredAt,
  amount: 4_000,
};
const captured: PaymentEvent = {
  type: 'capture_confirmed',
  occurredAt,
  amount: 4_000,
};

const effectsAfter = (events: readonly PaymentEvent[]) => {
  const last = events.at(-1);
  if (last === undefined) throw new Error('No events');
  return effectsOf(last, project(events), events.length);
};

describe('payment effects', () => {
  test('authorises a card payment and starts its expiry timer', () => {
    expect(effectsAfter([initiated])).toEqual({
      durableEffects: [
        {
          name: 'authorise-payment',
          input: {
            paymentId: 'payment-1',
            amount: 5_000,
            currency: 'GBP',
            cardToken: 'card-token-1',
          },
        },
        {
          name: 'expire-payment',
          input: { paymentId: 'payment-1', expiresAt: card.expiresAt },
        },
      ],
      published: undefined,
    });
  });

  test('only starts the expiry timer of a bank transfer', () => {
    const { cardToken: _cardToken, ...facts } = card;
    const bankTransfer: PaymentEvent = {
      type: 'payment_initiated',
      context: { ...facts, method: 'bank_transfer', transferReference: 'REF1' },
    };

    expect(
      effectsAfter([bankTransfer]).durableEffects.map(({ name }) => name),
    ).toEqual(['expire-payment']);
  });

  test('captures the requested amount', () => {
    expect(
      effectsAfter([initiated, authorised, captureRequested]).durableEffects,
    ).toEqual([
      {
        name: 'capture-payment',
        input: { paymentId: 'payment-1', amount: 4_000, currency: 'GBP' },
      },
    ]);
  });

  test('voids the authorisation of a cancelled card payment', () => {
    const cancelled: PaymentEvent = { type: 'payment_cancelled', occurredAt };

    expect(effectsAfter([initiated, authorised, cancelled])).toMatchObject({
      durableEffects: [
        { name: 'void-authorisation', input: { paymentId: 'payment-1' } },
      ],
      published: { detailType: 'payment.cancelled' },
    });
  });

  test('refunds the requested refund', () => {
    const refundRequested: PaymentEvent = {
      type: 'refund_requested',
      occurredAt,
      refundId: 'refund-1',
      amount: 1_000,
    };

    expect(
      effectsAfter([
        initiated,
        authorised,
        captureRequested,
        captured,
        refundRequested,
      ]).durableEffects,
    ).toEqual([
      {
        name: 'refund-payment',
        input: {
          paymentId: 'payment-1',
          refundId: 'refund-1',
          amount: 1_000,
          currency: 'GBP',
        },
      },
    ]);
  });

  test('publishes a capture with the amounts after the event', () => {
    expect(
      effectsAfter([initiated, authorised, captureRequested, captured])
        .published,
    ).toEqual({
      detailType: 'payment.captured',
      detail: {
        schemaVersion: 1,
        eventId: 'payment-1:4',
        occurredAt,
        paymentId: 'payment-1',
        orderId: 'order-1',
        method: 'card',
        currency: 'GBP',
        amount: 5_000,
        authorisedAmount: 5_000,
        capturedAmount: 4_000,
        refundedAmount: 0,
      },
    });
  });

  test('publishes a confirmed refund with its refund id', () => {
    const refundRequested: PaymentEvent = {
      type: 'refund_requested',
      occurredAt,
      refundId: 'refund-1',
      amount: 1_000,
    };
    const refundConfirmed: PaymentEvent = {
      type: 'refund_confirmed',
      occurredAt,
      refundId: 'refund-1',
    };

    expect(
      effectsAfter([
        initiated,
        authorised,
        captureRequested,
        captured,
        refundRequested,
        refundConfirmed,
      ]).published,
    ).toMatchObject({
      detailType: 'refund.confirmed',
      detail: { refundId: 'refund-1', refundedAmount: 1_000 },
    });
  });

  test('publishes nothing for an intent', () => {
    expect(
      effectsAfter([initiated, authorised, captureRequested]).published,
    ).toBeUndefined();
  });
});
