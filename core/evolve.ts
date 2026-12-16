import { assert, unreachable } from './assert.ts';
import { assertPaymentInvariants } from './payment-invariants.ts';
import type {
  PaymentContext,
  PaymentEvent,
  PaymentState,
  Refund,
  RefundConfirmed,
  RefundFailed,
} from './payment.ts';
import { findRefund } from './refunds.ts';
import { TRANSITIONS, canFollow, isTerminal } from './transitions.ts';

type LaterEvent = Exclude<PaymentEvent, { readonly type: 'payment_initiated' }>;

export const evolve = (
  state: PaymentState | undefined,
  event: PaymentEvent,
): PaymentState => {
  if (state === undefined) {
    assert(
      event.type === 'payment_initiated',
      'Payment stream is corrupt: the first event is not payment_initiated',
    );
    return assertPaymentInvariants(initiatedState(event.context));
  }
  assert(
    event.type !== 'payment_initiated',
    'Payment stream is corrupt: payment_initiated follows another event',
  );
  assert(
    !isTerminal(state.status),
    'Invariant terminal-is-final broken: an event follows a terminal status',
  );
  assert(
    canFollow(state.status, event.type),
    `Payment stream is corrupt: ${event.type} cannot follow ${state.status}`,
  );

  return assertPaymentInvariants({
    ...state,
    ...changesOf(state, event),
    status: TRANSITIONS[event.type].to ?? state.status,
  });
};

const initiatedState = (context: PaymentContext): PaymentState => ({
  context,
  status: context.method === 'card' ? 'authorising' : 'awaiting_funds',
  authorisedAmount: 0,
  capturedAmount: 0,
  refunds: [],
  acquirerReference: undefined,
  declineReason: undefined,
  captureFailureReason: undefined,
});

const changesOf = (
  state: PaymentState,
  event: LaterEvent,
): Partial<PaymentState> => {
  switch (event.type) {
    case 'authorisation_confirmed':
      return {
        authorisedAmount: event.authorisedAmount,
        acquirerReference: event.acquirerReference,
      };
    case 'authorisation_declined':
      return { declineReason: event.declineReason };
    case 'capture_failed':
      return { captureFailureReason: event.captureFailureReason };
    case 'capture_confirmed':
    case 'funds_received':
      return { capturedAmount: event.amount };
    case 'refund_requested':
      return {
        refunds: [
          ...state.refunds,
          {
            refundId: event.refundId,
            amount: event.amount,
            status: 'requested',
            failureReason: undefined,
          },
        ],
      };
    case 'refund_confirmed':
    case 'refund_failed':
      return { refunds: resolveRefund(state, event) };
    case 'capture_requested':
    case 'settlement_confirmed':
    case 'payment_cancelled':
    case 'payment_expired':
      return {};
    default:
      return unreachable(event, 'Unhandled payment event');
  }
};

const resolveRefund = (
  state: PaymentState,
  event: RefundConfirmed | RefundFailed,
): readonly Refund[] => {
  assert(
    findRefund(state, event.refundId)?.status === 'requested',
    `Payment stream is corrupt: ${event.type} names a refund that is not requested`,
  );
  const resolved: Partial<Refund> =
    event.type === 'refund_confirmed'
      ? { status: 'confirmed' }
      : { status: 'failed', failureReason: event.failureReason };

  return state.refunds.map((refund) =>
    refund.refundId === event.refundId ? { ...refund, ...resolved } : refund,
  );
};
