import { assert } from './assert.ts';
import type { Money, PaymentState, PaymentStatus } from './payment.ts';
import { pendingRefundAmount, refundedAmount } from './refunds.ts';

const COLLECTED: readonly PaymentStatus[] = ['captured', 'settled'];

export const isCollected = (status: PaymentStatus): boolean =>
  COLLECTED.includes(status);

const isWholeMoney = (value: Money): boolean =>
  Number.isInteger(value) && value >= 0;

// Called on every state evolve builds, so no path reaches a state that breaks an invariant in DOMAIN.md.
export const assertPaymentInvariants = (state: PaymentState): PaymentState => {
  const { context, status, authorisedAmount, capturedAmount, refunds } = state;

  assert(
    Number.isInteger(context.amount) && context.amount > 0,
    'Invariant amount-positive broken: the amount is not a positive integer',
  );
  assert(
    context.expiresAt > context.initiatedAt,
    'Payment context is corrupt: the expiry is not after the initiation',
  );
  assert(
    isWholeMoney(authorisedAmount) && isWholeMoney(capturedAmount),
    'Payment state is corrupt: an amount is not a whole number of minor units',
  );
  assert(
    isCollected(status) === capturedAmount > 0,
    'Payment state is corrupt: the captured amount does not match the status',
  );

  if (context.method === 'card') {
    assert(
      authorisedAmount <= context.amount,
      'Invariant captured-within-authorised broken: the authorised amount exceeds the amount',
    );
    assert(
      capturedAmount <= authorisedAmount,
      'Invariant captured-within-authorised broken: the captured amount exceeds the authorised amount',
    );
  } else {
    assert(
      authorisedAmount === 0,
      'Payment state is corrupt: a bank transfer has an authorised amount',
    );
    assert(
      capturedAmount === 0 || capturedAmount === context.amount,
      'Invariant funds-match-amount broken: the captured amount differs from the amount',
    );
  }

  assert(
    refunds.length === 0 || isCollected(status),
    'Invariant refund-requires-capture broken: a refund exists before capture',
  );
  assert(
    refunds.every(
      (refund) => Number.isInteger(refund.amount) && refund.amount > 0,
    ),
    'Payment state is corrupt: a refund amount is not a positive integer',
  );
  assert(
    new Set(refunds.map((refund) => refund.refundId)).size === refunds.length,
    'Payment state is corrupt: two refunds share a refund id',
  );
  assert(
    refundedAmount(state) + pendingRefundAmount(state) <= capturedAmount,
    'Invariant refunds-within-captured broken: the refunds exceed the captured amount',
  );

  return state;
};
