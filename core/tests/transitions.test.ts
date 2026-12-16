import { describe, expect, test } from 'bun:test';
import {
  decide,
  type PaymentCommand,
  type PaymentEvent,
  type PaymentState,
} from '../index.ts';
import {
  AMOUNT,
  BEFORE_EXPIRY,
  EXPIRES_AT,
  apply,
  bankTransferContext,
  cardContext,
  commands,
  states,
} from './payments.ts';

const approved = (
  state: PaymentState | undefined,
  command: PaymentCommand,
): { readonly event: PaymentEvent; readonly next: PaymentState } => {
  const decision = decide(state, command);
  if (decision.outcome === 'rejected')
    throw new Error(`Expected approval, got ${decision.rejection.code}`);
  const next = apply(state, decision);
  if (next === undefined) throw new Error('Approval produced no state');

  return { event: decision.events[0], next };
};

const rejection = (state: PaymentState | undefined, command: PaymentCommand) =>
  decide(state, command);

describe('initiate_payment', () => {
  test('starts a card payment as authorising', () => {
    const { event, next } = approved(undefined, commands.initiateCard);

    expect(event).toEqual({ type: 'payment_initiated', context: cardContext });
    expect(next).toEqual({
      context: cardContext,
      status: 'authorising',
      authorisedAmount: 0,
      capturedAmount: 0,
      refunds: [],
      acquirerReference: undefined,
      declineReason: undefined,
      captureFailureReason: undefined,
    });
  });

  test('starts a bank transfer as awaiting_funds', () => {
    const { next } = approved(undefined, commands.initiateBankTransfer);

    expect(next.context).toEqual(bankTransferContext);
    expect(next.status).toBe('awaiting_funds');
  });

  test('rejects a payment that already exists', () => {
    expect(rejection(states.authorising(), commands.initiateCard)).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'transition-not-allowed',
        reason: 'Initiation failed: the payment already exists',
      },
    });
  });
});

describe('authorisation', () => {
  test('confirm_authorisation records the authorised amount and acquirer reference', () => {
    const { event, next } = approved(
      states.authorising(),
      commands.confirmAuthorisation,
    );

    expect(event).toEqual({
      type: 'authorisation_confirmed',
      occurredAt: BEFORE_EXPIRY,
      authorisedAmount: AMOUNT,
      acquirerReference: 'acquirer-1',
    });
    expect(next.status).toBe('authorised');
    expect(next.authorisedAmount).toBe(AMOUNT);
    expect(next.acquirerReference).toBe('acquirer-1');
  });

  test('confirm_authorisation accepts a partial authorisation', () => {
    const { next } = approved(states.authorising(), {
      ...commands.confirmAuthorisation,
      authorisedAmount: AMOUNT - 1,
    });

    expect(next.authorisedAmount).toBe(AMOUNT - 1);
  });

  test('confirm_authorisation rejects an authorised amount above the amount', () => {
    expect(
      rejection(states.authorising(), {
        ...commands.confirmAuthorisation,
        authorisedAmount: AMOUNT + 1,
      }),
    ).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'captured-within-authorised',
        reason: 'Authorisation failed: authorised amount exceeds amount',
      },
    });
  });

  test('decline_authorisation records the decline reason', () => {
    const { event, next } = approved(
      states.authorising(),
      commands.declineAuthorisation,
    );

    expect(event).toEqual({
      type: 'authorisation_declined',
      occurredAt: BEFORE_EXPIRY,
      declineReason: 'insufficient_funds',
    });
    expect(next.status).toBe('declined');
    expect(next.declineReason).toBe('insufficient_funds');
  });
});

describe('capture', () => {
  test('request_capture moves an authorised payment to capturing', () => {
    const { event, next } = approved(
      states.authorised(),
      commands.requestCapture,
    );

    expect(event).toEqual({
      type: 'capture_requested',
      occurredAt: BEFORE_EXPIRY,
      amount: AMOUNT,
    });
    expect(next.status).toBe('capturing');
    expect(next.capturedAmount).toBe(0);
  });

  test('request_capture rejects an amount above the authorised amount', () => {
    const authorised = approved(states.authorising(), {
      ...commands.confirmAuthorisation,
      authorisedAmount: 6_000,
    }).next;

    expect(
      rejection(authorised, { ...commands.requestCapture, amount: 6_001 }),
    ).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'captured-within-authorised',
        reason: 'Capture failed: amount exceeds authorised amount',
      },
    });
  });

  test('confirm_capture records the captured amount', () => {
    const { event, next } = approved(
      states.capturing(),
      commands.confirmCapture,
    );

    expect(event).toEqual({
      type: 'capture_confirmed',
      occurredAt: BEFORE_EXPIRY,
      amount: AMOUNT,
    });
    expect(next.status).toBe('captured');
    expect(next.capturedAmount).toBe(AMOUNT);
  });

  test('confirm_capture rejects an amount above the authorised amount', () => {
    expect(
      rejection(states.capturing(), {
        ...commands.confirmCapture,
        amount: AMOUNT + 1,
      }),
    ).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'captured-within-authorised',
        reason: 'Capture failed: captured amount exceeds authorised amount',
      },
    });
  });

  test('fail_capture returns the payment to authorised with the failure reason', () => {
    const { event, next } = approved(states.capturing(), commands.failCapture);

    expect(event).toEqual({
      type: 'capture_failed',
      occurredAt: BEFORE_EXPIRY,
      captureFailureReason: 'acquirer_timeout',
    });
    expect(next.status).toBe('authorised');
    expect(next.captureFailureReason).toBe('acquirer_timeout');
    expect(next.authorisedAmount).toBe(AMOUNT);
  });
});

describe('confirm_funds_received', () => {
  test('captures a bank transfer that carries exactly the amount', () => {
    const { event, next } = approved(
      states.awaitingFunds(),
      commands.confirmFundsReceived,
    );

    expect(event).toEqual({
      type: 'funds_received',
      occurredAt: BEFORE_EXPIRY,
      amount: AMOUNT,
    });
    expect(next.status).toBe('captured');
    expect(next.capturedAmount).toBe(AMOUNT);
  });

  test.each([AMOUNT - 1, AMOUNT + 1])(
    'rejects funds of %p that differ from the amount',
    (amount) => {
      expect(
        rejection(states.awaitingFunds(), {
          ...commands.confirmFundsReceived,
          amount,
        }),
      ).toEqual({
        outcome: 'rejected',
        rejection: {
          code: 'funds-match-amount',
          reason:
            'Funds received failed: amount differs from the payment amount',
        },
      });
    },
  );
});

describe('confirm_settlement', () => {
  test('settles a captured payment', () => {
    const { event, next } = approved(
      states.captured(),
      commands.confirmSettlement,
    );

    expect(event).toEqual({
      type: 'settlement_confirmed',
      occurredAt: BEFORE_EXPIRY,
    });
    expect(next.status).toBe('settled');
    expect(next.capturedAmount).toBe(AMOUNT);
  });
});

describe('cancel_payment', () => {
  test.each([
    ['authorised', states.authorised],
    ['awaiting_funds', states.awaitingFunds],
  ])('cancels a payment that is %s', (_status, state) => {
    const { event, next } = approved(state(), commands.cancelPayment);

    expect(event).toEqual({
      type: 'payment_cancelled',
      occurredAt: BEFORE_EXPIRY,
    });
    expect(next.status).toBe('cancelled');
  });
});

describe('expire_payment', () => {
  test.each([
    ['authorised', states.authorised],
    ['awaiting_funds', states.awaitingFunds],
  ])('expires a payment that is %s', (_status, state) => {
    const { event, next } = approved(state(), commands.expirePayment);

    expect(event).toEqual({
      type: 'payment_expired',
      occurredAt: commands.expirePayment.occurredAt,
    });
    expect(next.status).toBe('expired');
  });

  test('expires a payment exactly at its expiry', () => {
    const { next } = approved(states.authorised(), {
      ...commands.expirePayment,
      occurredAt: EXPIRES_AT,
    });

    expect(next.status).toBe('expired');
  });

  test('rejects an expiry before the payment reaches it', () => {
    expect(
      rejection(states.authorised(), {
        ...commands.expirePayment,
        occurredAt: '2026-01-07T23:59:59.999Z',
      }),
    ).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'expiry-not-reached',
        reason: 'Expiry failed: the payment has not reached its expiry',
      },
    });
  });
});
