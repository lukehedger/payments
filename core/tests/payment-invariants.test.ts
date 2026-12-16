import { describe, expect, test } from 'bun:test';
import { AssertionError, type PaymentState, type Refund } from '../index.ts';
import { assertPaymentInvariants } from '../payment-invariants.ts';
import { AMOUNT, bankTransferContext, states } from './payments.ts';

const requested = (refundId: string, amount: number): Refund => ({
  refundId,
  amount,
  status: 'requested',
  failureReason: undefined,
});

const valid: Record<string, () => PaymentState> = {
  'a captured card payment with a refund': () => ({
    ...states.captured(),
    refunds: [requested('refund-1', AMOUNT)],
  }),
  'a settled bank transfer': () => ({
    ...states.awaitingFunds(),
    status: 'settled',
    capturedAmount: AMOUNT,
  }),
  'an expired bank transfer': states.expired,
  'a payment one minor unit past initiation': () => ({
    ...states.authorising(),
    context: {
      ...states.authorising().context,
      expiresAt: '2026-01-01T00:00:00.001Z',
    },
  }),
};

const broken: Record<string, readonly [() => PaymentState, string]> = {
  'a zero amount': [
    () => ({
      ...states.awaitingFunds(),
      context: { ...bankTransferContext, amount: 0 },
    }),
    'Invariant amount-positive broken: the amount is not a positive integer',
  ],
  'a fractional amount': [
    () => ({
      ...states.awaitingFunds(),
      context: { ...bankTransferContext, amount: 1.5 },
    }),
    'Invariant amount-positive broken: the amount is not a positive integer',
  ],
  'an expiry at the initiation': [
    () => ({
      ...states.awaitingFunds(),
      context: {
        ...bankTransferContext,
        expiresAt: bankTransferContext.initiatedAt,
      },
    }),
    'Payment context is corrupt: the expiry is not after the initiation',
  ],
  'a negative authorised amount': [
    () => ({ ...states.authorising(), authorisedAmount: -1 }),
    'Payment state is corrupt: an amount is not a whole number of minor units',
  ],
  'a fractional captured amount': [
    () => ({ ...states.captured(), capturedAmount: 0.5 }),
    'Payment state is corrupt: an amount is not a whole number of minor units',
  ],
  'a captured status with nothing captured': [
    () => ({ ...states.captured(), capturedAmount: 0 }),
    'Payment state is corrupt: the captured amount does not match the status',
  ],
  'a captured amount before capture': [
    () => ({ ...states.authorised(), capturedAmount: 1 }),
    'Payment state is corrupt: the captured amount does not match the status',
  ],
  'an authorised amount above the amount': [
    () => ({ ...states.authorised(), authorisedAmount: AMOUNT + 1 }),
    'Invariant captured-within-authorised broken: the authorised amount exceeds the amount',
  ],
  'a captured amount above the authorised amount': [
    () => ({ ...states.captured(), authorisedAmount: AMOUNT - 1 }),
    'Invariant captured-within-authorised broken: the captured amount exceeds the authorised amount',
  ],
  'a bank transfer with an authorised amount': [
    () => ({ ...states.awaitingFunds(), authorisedAmount: 1 }),
    'Payment state is corrupt: a bank transfer has an authorised amount',
  ],
  'a bank transfer that captured less than the amount': [
    () => ({
      ...states.awaitingFunds(),
      status: 'captured',
      capturedAmount: AMOUNT - 1,
    }),
    'Invariant funds-match-amount broken: the captured amount differs from the amount',
  ],
  'a refund before capture': [
    () => ({ ...states.authorised(), refunds: [requested('refund-1', 1)] }),
    'Invariant refund-requires-capture broken: a refund exists before capture',
  ],
  'a refund of zero': [
    () => ({ ...states.captured(), refunds: [requested('refund-1', 0)] }),
    'Payment state is corrupt: a refund amount is not a positive integer',
  ],
  'a fractional refund': [
    () => ({ ...states.captured(), refunds: [requested('refund-1', 0.5)] }),
    'Payment state is corrupt: a refund amount is not a positive integer',
  ],
  'two refunds with one refund id': [
    () => ({
      ...states.captured(),
      refunds: [requested('refund-1', 1), requested('refund-1', 1)],
    }),
    'Payment state is corrupt: two refunds share a refund id',
  ],
  'refunds above the captured amount': [
    () => ({
      ...states.captured(),
      refunds: [
        requested('refund-1', AMOUNT / 2),
        { ...requested('refund-2', AMOUNT / 2 + 1), status: 'confirmed' },
      ],
    }),
    'Invariant refunds-within-captured broken: the refunds exceed the captured amount',
  ],
};

describe('assertPaymentInvariants', () => {
  test.each(Object.entries(valid))('accepts %s', (_case, state) => {
    const built = state();
    expect(assertPaymentInvariants(built)).toBe(built);
  });

  test.each(Object.entries(broken))(
    'asserts on %s',
    (_case, [state, message]) => {
      expect(() => assertPaymentInvariants(state())).toThrow(
        new AssertionError(message),
      );
    },
  );
});
