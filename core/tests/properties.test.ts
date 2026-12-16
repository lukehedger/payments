import { describe } from 'bun:test';
import fc from 'fast-check';
import {
  decide,
  pendingRefundAmount,
  refundedAmount,
  type Decision,
  type PaymentCommand,
  type PaymentEvent,
  type PaymentState,
  type PaymentStatus,
} from '../index.ts';
import { invariant } from './invariant.ts';
import {
  AFTER_EXPIRY,
  BEFORE_EXPIRY,
  EXPIRES_AT,
  PAYMENT_ID,
  apply,
  bankTransferContext,
  cardContext,
} from './payments.ts';

type Step = {
  readonly state: PaymentState;
  readonly decision: Decision<PaymentEvent>;
  readonly next: PaymentState;
};

const AMOUNTS = [1, 100, 10_000] as const;
const amount = fc.oneof(
  { arbitrary: fc.constantFrom(...AMOUNTS), weight: 4 },
  fc.integer({ min: 1, max: 12_000 }),
);
const occurredAt = fc.constantFrom(BEFORE_EXPIRY, EXPIRES_AT, AFTER_EXPIRY);
const reason = fc.constantFrom('acquirer_timeout', 'insufficient_funds');

// Each command builds from its position, so every requested refund gets its own refund id.
type BuildCommand = (position: number) => PaymentCommand;
type Base = { readonly paymentId: string; readonly occurredAt: string };

// The commands that end a payment come rarely, so most histories reach capture and refunds.
const later = <Facts>(
  facts: fc.Arbitrary<Facts>,
  build: (base: Base, chosen: Facts, position: number) => PaymentCommand,
  weight = 4,
): fc.WeightedArbitrary<BuildCommand> => ({
  weight,
  arbitrary: fc.tuple(facts, occurredAt).map(
    ([chosen, at]) =>
      (position) =>
        build({ paymentId: PAYMENT_ID, occurredAt: at }, chosen, position),
  ),
});

const none = fc.constant(undefined);
// A refund result names a refund requested a few commands earlier, so most results find their refund.
const refundsBack = fc.integer({ min: 1, max: 4 });

const laterCommand: fc.Arbitrary<BuildCommand> = fc.oneof(
  later(amount, (base, authorisedAmount) => ({
    ...base,
    type: 'confirm_authorisation',
    authorisedAmount,
    acquirerReference: 'acquirer-1',
  })),
  later(
    reason,
    (base, declineReason) => ({
      ...base,
      type: 'decline_authorisation',
      declineReason,
    }),
    1,
  ),
  later(amount, (base, value) => ({
    ...base,
    type: 'request_capture',
    amount: value,
  })),
  later(amount, (base, value) => ({
    ...base,
    type: 'confirm_capture',
    amount: value,
  })),
  later(reason, (base, captureFailureReason) => ({
    ...base,
    type: 'fail_capture',
    captureFailureReason,
  })),
  later(amount, (base, value) => ({
    ...base,
    type: 'confirm_funds_received',
    amount: value,
  })),
  later(none, (base) => ({ ...base, type: 'confirm_settlement' })),
  later(none, (base) => ({ ...base, type: 'cancel_payment' }), 1),
  later(none, (base) => ({ ...base, type: 'expire_payment' }), 1),
  later(amount, (base, value, position) => ({
    ...base,
    type: 'request_refund',
    refundId: `refund-${position}`,
    amount: value,
  })),
  later(refundsBack, (base, back, position) => ({
    ...base,
    type: 'confirm_refund',
    refundId: `refund-${position - back}`,
  })),
  later(
    fc.tuple(refundsBack, reason),
    (base, [back, failureReason], position) => ({
      ...base,
      type: 'fail_refund',
      refundId: `refund-${position - back}`,
      failureReason,
    }),
  ),
);

const initiation: fc.Arbitrary<PaymentCommand> = fc
  .tuple(
    fc.constantFrom(cardContext, bankTransferContext),
    fc.constantFrom(...AMOUNTS),
  )
  .map(([context, value]) => ({
    type: 'initiate_payment',
    context: { ...context, amount: value },
  }));

// A generated history runs through decide and evolve the way the gate runs it, so every reachable state is checked.
const history: fc.Arbitrary<readonly Step[]> = fc
  .tuple(initiation, fc.array(laterCommand, { minLength: 10, maxLength: 40 }))
  .map(([initiate, builders]) => {
    const first = apply(undefined, decide(undefined, initiate));
    if (first === undefined) throw new Error('Initiation produced no state');

    return builders.reduce<Step[]>(
      (steps, build, position) => {
        const state = steps.at(-1)?.next ?? first;
        const decision = decide(state, build(position));
        const next = apply(state, decision) ?? state;
        return [...steps, { state, decision, next }];
      },
      [{ state: first, decision: decide(undefined, initiate), next: first }],
    );
  });

const everyState =
  (
    holds: (state: PaymentState) => boolean,
  ): ((steps: readonly Step[]) => boolean) =>
  (steps) =>
    steps.every(({ next }) => holds(next));

const COLLECTED: readonly PaymentStatus[] = ['captured', 'settled'];
const TERMINAL: readonly PaymentStatus[] = ['declined', 'cancelled', 'expired'];

describe('payment invariants', () => {
  invariant(
    'amount-positive',
    history,
    everyState(
      ({ context }) => Number.isInteger(context.amount) && context.amount > 0,
    ),
  );

  invariant(
    'captured-within-authorised',
    history,
    everyState(
      (state) =>
        state.context.method !== 'card' ||
        (state.capturedAmount <= state.authorisedAmount &&
          state.authorisedAmount <= state.context.amount),
    ),
  );

  invariant(
    'funds-match-amount',
    history,
    everyState(
      (state) =>
        state.context.method !== 'bank_transfer' ||
        state.capturedAmount ===
          (COLLECTED.includes(state.status) ? state.context.amount : 0),
    ),
  );

  invariant(
    'refunds-within-captured',
    history,
    everyState(
      (state) =>
        refundedAmount(state) + pendingRefundAmount(state) <=
        state.capturedAmount,
    ),
  );

  invariant(
    'refund-requires-capture',
    history,
    everyState(
      (state) => state.refunds.length === 0 || COLLECTED.includes(state.status),
    ),
  );

  invariant('terminal-is-final', history, (steps) =>
    steps
      .slice(1)
      .filter(({ state }) => TERMINAL.includes(state.status))
      .every(({ decision }) => decision.outcome === 'rejected'),
  );
});
