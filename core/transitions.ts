import type { PaymentCommand, PaymentEvent, PaymentStatus } from './payment.ts';

export type LaterCommandName = Exclude<
  PaymentCommand['type'],
  'initiate_payment'
>;
export type LaterEventName = Exclude<PaymentEvent['type'], 'payment_initiated'>;

type Transition = {
  readonly from: readonly PaymentStatus[];
  // Undefined leaves the status unchanged.
  readonly to: PaymentStatus | undefined;
};

// The transition table of DOMAIN.md section 3.1, keyed by the event each command produces.
export const TRANSITIONS: Readonly<Record<LaterEventName, Transition>> = {
  authorisation_confirmed: { from: ['authorising'], to: 'authorised' },
  authorisation_declined: { from: ['authorising'], to: 'declined' },
  capture_requested: { from: ['authorised'], to: 'capturing' },
  capture_confirmed: { from: ['capturing'], to: 'captured' },
  capture_failed: { from: ['capturing'], to: 'authorised' },
  funds_received: { from: ['awaiting_funds'], to: 'captured' },
  settlement_confirmed: { from: ['captured'], to: 'settled' },
  payment_cancelled: {
    from: ['authorised', 'awaiting_funds'],
    to: 'cancelled',
  },
  payment_expired: { from: ['authorised', 'awaiting_funds'], to: 'expired' },
  refund_requested: { from: ['captured', 'settled'], to: undefined },
  refund_confirmed: { from: ['captured', 'settled'], to: undefined },
  refund_failed: { from: ['captured', 'settled'], to: undefined },
};

export const EVENT_OF: Readonly<Record<LaterCommandName, LaterEventName>> = {
  confirm_authorisation: 'authorisation_confirmed',
  decline_authorisation: 'authorisation_declined',
  request_capture: 'capture_requested',
  confirm_capture: 'capture_confirmed',
  fail_capture: 'capture_failed',
  confirm_funds_received: 'funds_received',
  confirm_settlement: 'settlement_confirmed',
  cancel_payment: 'payment_cancelled',
  expire_payment: 'payment_expired',
  request_refund: 'refund_requested',
  confirm_refund: 'refund_confirmed',
  fail_refund: 'refund_failed',
};

const TERMINAL: readonly PaymentStatus[] = ['declined', 'cancelled', 'expired'];

export const isTerminal = (status: PaymentStatus): boolean =>
  TERMINAL.includes(status);

export const canFollow = (
  status: PaymentStatus,
  event: LaterEventName,
): boolean => TRANSITIONS[event].from.includes(status);
