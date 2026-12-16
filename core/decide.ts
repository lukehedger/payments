import { assert, unreachable } from './assert.ts';
import type {
  Decision,
  InitiatePayment,
  Money,
  PaymentCommand,
  PaymentEvent,
  PaymentState,
  RejectionCode,
} from './payment.ts';
import { findRefund, refundableAmount } from './refunds.ts';
import { EVENT_OF, canFollow, isTerminal } from './transitions.ts';

type LaterCommand = Exclude<PaymentCommand, InitiatePayment>;

const REFUND_COMMANDS: readonly PaymentCommand['type'][] = [
  'request_refund',
  'confirm_refund',
  'fail_refund',
];

export const decide = (
  state: PaymentState | undefined,
  command: PaymentCommand,
): Decision<PaymentEvent> => {
  if (command.type === 'initiate_payment') {
    if (state !== undefined)
      return reject(
        'transition-not-allowed',
        'Initiation failed: the payment already exists',
      );
    return approve({ type: 'payment_initiated', context: command.context });
  }
  if (state === undefined)
    return reject(
      'transition-not-allowed',
      `${command.type} failed: the payment does not exist`,
    );

  assert(
    command.paymentId === state.context.paymentId,
    'Command reached the stream of another payment',
  );
  if (isTerminal(state.status))
    return reject(
      'terminal-is-final',
      `${command.type} failed: the payment is ${state.status}`,
    );
  if (!canFollow(state.status, EVENT_OF[command.type])) {
    const code = REFUND_COMMANDS.includes(command.type)
      ? 'refund-requires-capture'
      : 'transition-not-allowed';
    return reject(
      code,
      `${command.type} failed: the payment is ${state.status}`,
    );
  }

  return decideLater(state, command);
};

const decideLater = (
  state: PaymentState,
  command: LaterCommand,
): Decision<PaymentEvent> => {
  const { occurredAt } = command;

  switch (command.type) {
    case 'confirm_authorisation':
      assertPositive(command.authorisedAmount);
      if (command.authorisedAmount > state.context.amount)
        return reject(
          'captured-within-authorised',
          'Authorisation failed: authorised amount exceeds amount',
        );
      return approve({
        type: 'authorisation_confirmed',
        occurredAt,
        authorisedAmount: command.authorisedAmount,
        acquirerReference: command.acquirerReference,
      });
    case 'decline_authorisation':
      return approve({
        type: 'authorisation_declined',
        occurredAt,
        declineReason: command.declineReason,
      });
    case 'request_capture':
      assertPositive(command.amount);
      if (command.amount > state.authorisedAmount)
        return reject(
          'captured-within-authorised',
          'Capture failed: amount exceeds authorised amount',
        );
      return approve({
        type: 'capture_requested',
        occurredAt,
        amount: command.amount,
      });
    case 'confirm_capture':
      assertPositive(command.amount);
      if (command.amount > state.authorisedAmount)
        return reject(
          'captured-within-authorised',
          'Capture failed: captured amount exceeds authorised amount',
        );
      return approve({
        type: 'capture_confirmed',
        occurredAt,
        amount: command.amount,
      });
    case 'fail_capture':
      return approve({
        type: 'capture_failed',
        occurredAt,
        captureFailureReason: command.captureFailureReason,
      });
    case 'confirm_funds_received':
      assertPositive(command.amount);
      if (command.amount !== state.context.amount)
        return reject(
          'funds-match-amount',
          'Funds received failed: amount differs from the payment amount',
        );
      return approve({
        type: 'funds_received',
        occurredAt,
        amount: command.amount,
      });
    case 'confirm_settlement':
      return approve({ type: 'settlement_confirmed', occurredAt });
    case 'cancel_payment':
      return approve({ type: 'payment_cancelled', occurredAt });
    case 'expire_payment':
      if (occurredAt < state.context.expiresAt)
        return reject(
          'expiry-not-reached',
          'Expiry failed: the payment has not reached its expiry',
        );
      return approve({ type: 'payment_expired', occurredAt });
    case 'request_refund':
      assertPositive(command.amount);
      if (command.amount > refundableAmount(state))
        return reject(
          'refunds-within-captured',
          'Refund failed: amount exceeds the refundable amount',
        );
      return approve({
        type: 'refund_requested',
        occurredAt,
        refundId: command.refundId,
        amount: command.amount,
      });
    case 'confirm_refund':
      if (!isRequested(state, command.refundId))
        return reject(
          'refund-not-requested',
          'Refund confirmation failed: the refund is not requested',
        );
      return approve({
        type: 'refund_confirmed',
        occurredAt,
        refundId: command.refundId,
      });
    case 'fail_refund':
      if (!isRequested(state, command.refundId))
        return reject(
          'refund-not-requested',
          'Refund failure could not be recorded: the refund is not requested',
        );
      return approve({
        type: 'refund_failed',
        occurredAt,
        refundId: command.refundId,
        failureReason: command.failureReason,
      });
    default:
      return unreachable(command, 'Unhandled payment command');
  }
};

// The schema refuses a non-positive amount, so one reaching the core is a bug in the shell.
const assertPositive = (amount: Money): void =>
  assert(
    Number.isInteger(amount) && amount > 0,
    'Command amount is not a positive integer',
  );

const isRequested = (state: PaymentState, refundId: string): boolean =>
  findRefund(state, refundId)?.status === 'requested';

const approve = (event: PaymentEvent): Decision<PaymentEvent> => ({
  outcome: 'approved',
  events: [event],
});

const reject = (
  code: RejectionCode,
  reason: string,
): Decision<PaymentEvent> => ({
  outcome: 'rejected',
  rejection: { code, reason },
});
