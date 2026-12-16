import { describe, expect, test } from 'bun:test';
import { AssertionError, evolve, type PaymentEvent } from '../index.ts';
import { AMOUNT, BEFORE_EXPIRY, cardContext, states } from './payments.ts';

const occurredAt = BEFORE_EXPIRY;

describe('evolve on a corrupt stream', () => {
  test('asserts when the first event is not payment_initiated', () => {
    expect(() =>
      evolve(undefined, { type: 'payment_cancelled', occurredAt }),
    ).toThrow(
      new AssertionError(
        'Payment stream is corrupt: the first event is not payment_initiated',
      ),
    );
  });

  test('asserts when payment_initiated follows another event', () => {
    expect(() =>
      evolve(states.authorising(), {
        type: 'payment_initiated',
        context: cardContext,
      }),
    ).toThrow(
      new AssertionError(
        'Payment stream is corrupt: payment_initiated follows another event',
      ),
    );
  });

  test.each([states.declined, states.cancelled, states.expired])(
    'asserts when an event follows a terminal status',
    (state) => {
      expect(() =>
        evolve(state(), { type: 'settlement_confirmed', occurredAt }),
      ).toThrow(
        new AssertionError(
          'Invariant terminal-is-final broken: an event follows a terminal status',
        ),
      );
    },
  );

  test('asserts when an event does not follow the current status', () => {
    expect(() =>
      evolve(states.authorised(), {
        type: 'capture_confirmed',
        occurredAt,
        amount: AMOUNT,
      }),
    ).toThrow(
      new AssertionError(
        'Payment stream is corrupt: capture_confirmed cannot follow authorised',
      ),
    );
  });

  test.each<PaymentEvent>([
    { type: 'refund_confirmed', occurredAt, refundId: 'refund-9' },
    {
      type: 'refund_failed',
      occurredAt,
      refundId: 'refund-9',
      failureReason: 'card_closed',
    },
  ])('asserts when $type names no requested refund', (event) => {
    expect(() => evolve(states.captured(), event)).toThrow(
      new AssertionError(
        `Payment stream is corrupt: ${event.type} names a refund that is not requested`,
      ),
    );
  });
});

describe('evolve asserts the invariants on the state it builds', () => {
  test('a context with a non-positive amount', () => {
    expect(() =>
      evolve(undefined, {
        type: 'payment_initiated',
        context: { ...cardContext, amount: 0 },
      }),
    ).toThrow(AssertionError);
  });

  test('an authorisation above the amount', () => {
    expect(() =>
      evolve(states.authorising(), {
        type: 'authorisation_confirmed',
        occurredAt,
        authorisedAmount: AMOUNT + 1,
        acquirerReference: 'acquirer-1',
      }),
    ).toThrow(
      new AssertionError(
        'Invariant captured-within-authorised broken: the authorised amount exceeds the amount',
      ),
    );
  });

  test('a capture above the authorised amount', () => {
    expect(() =>
      evolve(states.capturing(), {
        type: 'capture_confirmed',
        occurredAt,
        amount: AMOUNT + 1,
      }),
    ).toThrow(
      new AssertionError(
        'Invariant captured-within-authorised broken: the captured amount exceeds the authorised amount',
      ),
    );
  });

  test('funds that differ from the amount', () => {
    expect(() =>
      evolve(states.awaitingFunds(), {
        type: 'funds_received',
        occurredAt,
        amount: AMOUNT - 1,
      }),
    ).toThrow(
      new AssertionError(
        'Invariant funds-match-amount broken: the captured amount differs from the amount',
      ),
    );
  });

  test('a refund above the captured amount', () => {
    expect(() =>
      evolve(states.captured(), {
        type: 'refund_requested',
        occurredAt,
        refundId: 'refund-1',
        amount: AMOUNT + 1,
      }),
    ).toThrow(
      new AssertionError(
        'Invariant refunds-within-captured broken: the refunds exceed the captured amount',
      ),
    );
  });
});
