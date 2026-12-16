// Every name DOMAIN.md defines. The domain drift fitness function fails when the two disagree.
export const vocabulary = {
  commands: [
    'initiate_payment',
    'confirm_authorisation',
    'decline_authorisation',
    'request_capture',
    'confirm_capture',
    'fail_capture',
    'confirm_funds_received',
    'confirm_settlement',
    'cancel_payment',
    'expire_payment',
    'request_refund',
    'confirm_refund',
    'fail_refund',
  ],
  events: [
    'payment_initiated',
    'authorisation_confirmed',
    'authorisation_declined',
    'capture_requested',
    'capture_confirmed',
    'capture_failed',
    'funds_received',
    'settlement_confirmed',
    'payment_cancelled',
    'payment_expired',
    'refund_requested',
    'refund_confirmed',
    'refund_failed',
  ],
  statuses: [
    'authorising',
    'awaiting_funds',
    'authorised',
    'capturing',
    'captured',
    'settled',
    'declined',
    'cancelled',
    'expired',
  ],
  invariants: [
    'amount-positive',
    'captured-within-authorised',
    'funds-match-amount',
    'refunds-within-captured',
    'refund-requires-capture',
    'terminal-is-final',
  ],
} as const;

export type CommandName = (typeof vocabulary.commands)[number];
export type EventName = (typeof vocabulary.events)[number];
export type StatusName = (typeof vocabulary.statuses)[number];
export type InvariantName = (typeof vocabulary.invariants)[number];
