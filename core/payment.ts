import type {
  CommandName,
  EventName,
  InvariantName,
  StatusName,
} from './vocabulary.ts';

// An integer in minor units of the currency of the payment.
export type Money = number;

// An ISO 8601 instant in UTC, as `Date.prototype.toISOString` writes it, so two instants compare as strings.
export type Instant = string;

export type PaymentMethod = 'card' | 'bank_transfer';

export type PaymentStatus = StatusName;

type PaymentContextFacts = {
  readonly paymentId: string;
  readonly orderId: string;
  readonly amount: Money;
  readonly currency: string;
  readonly initiatedAt: Instant;
  readonly expiresAt: Instant;
};

export type CardPaymentContext = PaymentContextFacts & {
  readonly method: Extract<PaymentMethod, 'card'>;
  readonly cardToken: string;
};

export type BankTransferPaymentContext = PaymentContextFacts & {
  readonly method: Extract<PaymentMethod, 'bank_transfer'>;
  readonly transferReference: string;
};

export type PaymentContext = CardPaymentContext | BankTransferPaymentContext;

export type RefundStatus = 'requested' | 'confirmed' | 'failed';

export type Refund = {
  readonly refundId: string;
  readonly amount: Money;
  readonly status: RefundStatus;
  readonly failureReason: string | undefined;
};

export type PaymentState = {
  readonly context: PaymentContext;
  readonly status: PaymentStatus;
  readonly authorisedAmount: Money;
  readonly capturedAmount: Money;
  readonly refunds: readonly Refund[];
  readonly acquirerReference: string | undefined;
  readonly declineReason: string | undefined;
  readonly captureFailureReason: string | undefined;
};

// A name outside the vocabulary fails to compile, so a command or event exists only once DOMAIN.md names it.
type Command<Name extends CommandName, Facts> = { readonly type: Name } & Facts;
type Event<Name extends EventName, Facts> = { readonly type: Name } & Facts;

type LaterCommand<Name extends CommandName, Facts> = Command<
  Name,
  { readonly paymentId: string; readonly occurredAt: Instant } & Facts
>;
type LaterEvent<Name extends EventName, Facts> = Event<
  Name,
  { readonly occurredAt: Instant } & Facts
>;

type None = Record<never, never>;
type Amount = { readonly amount: Money };
type RefundReference = { readonly refundId: string };

export type InitiatePayment = Command<
  'initiate_payment',
  { readonly context: PaymentContext }
>;
export type ConfirmAuthorisation = LaterCommand<
  'confirm_authorisation',
  { readonly authorisedAmount: Money; readonly acquirerReference: string }
>;
export type DeclineAuthorisation = LaterCommand<
  'decline_authorisation',
  { readonly declineReason: string }
>;
export type RequestCapture = LaterCommand<'request_capture', Amount>;
export type ConfirmCapture = LaterCommand<'confirm_capture', Amount>;
export type FailCapture = LaterCommand<
  'fail_capture',
  { readonly captureFailureReason: string }
>;
export type ConfirmFundsReceived = LaterCommand<
  'confirm_funds_received',
  Amount
>;
export type ConfirmSettlement = LaterCommand<'confirm_settlement', None>;
export type CancelPayment = LaterCommand<'cancel_payment', None>;
export type ExpirePayment = LaterCommand<'expire_payment', None>;
export type RequestRefund = LaterCommand<
  'request_refund',
  RefundReference & Amount
>;
export type ConfirmRefund = LaterCommand<'confirm_refund', RefundReference>;
export type FailRefund = LaterCommand<
  'fail_refund',
  RefundReference & { readonly failureReason: string }
>;

export type PaymentCommand =
  | InitiatePayment
  | ConfirmAuthorisation
  | DeclineAuthorisation
  | RequestCapture
  | ConfirmCapture
  | FailCapture
  | ConfirmFundsReceived
  | ConfirmSettlement
  | CancelPayment
  | ExpirePayment
  | RequestRefund
  | ConfirmRefund
  | FailRefund;

export type PaymentInitiated = Event<
  'payment_initiated',
  { readonly context: PaymentContext }
>;
export type AuthorisationConfirmed = LaterEvent<
  'authorisation_confirmed',
  { readonly authorisedAmount: Money; readonly acquirerReference: string }
>;
export type AuthorisationDeclined = LaterEvent<
  'authorisation_declined',
  { readonly declineReason: string }
>;
export type CaptureRequested = LaterEvent<'capture_requested', Amount>;
export type CaptureConfirmed = LaterEvent<'capture_confirmed', Amount>;
export type CaptureFailed = LaterEvent<
  'capture_failed',
  { readonly captureFailureReason: string }
>;
export type FundsReceived = LaterEvent<'funds_received', Amount>;
export type SettlementConfirmed = LaterEvent<'settlement_confirmed', None>;
export type PaymentCancelled = LaterEvent<'payment_cancelled', None>;
export type PaymentExpired = LaterEvent<'payment_expired', None>;
export type RefundRequested = LaterEvent<
  'refund_requested',
  RefundReference & Amount
>;
export type RefundConfirmed = LaterEvent<'refund_confirmed', RefundReference>;
export type RefundFailed = LaterEvent<
  'refund_failed',
  RefundReference & { readonly failureReason: string }
>;

export type PaymentEvent =
  | PaymentInitiated
  | AuthorisationConfirmed
  | AuthorisationDeclined
  | CaptureRequested
  | CaptureConfirmed
  | CaptureFailed
  | FundsReceived
  | SettlementConfirmed
  | PaymentCancelled
  | PaymentExpired
  | RefundRequested
  | RefundConfirmed
  | RefundFailed;

// A status rejection that protects no invariant, such as a capture before authorisation, is `transition-not-allowed`.
export type RejectionCode =
  | InvariantName
  | 'transition-not-allowed'
  | 'refund-not-requested'
  | 'expiry-not-reached';

export type PaymentRejection = {
  readonly code: RejectionCode;
  readonly reason: string;
};

export type Decision<Event> =
  | { readonly outcome: 'approved'; readonly events: readonly [Event] }
  | { readonly outcome: 'rejected'; readonly rejection: PaymentRejection };

// Fails to compile when the vocabulary and the unions disagree, so no name in DOMAIN.md lacks a type.
type Covers<Names, Members> = [Names] extends [Members]
  ? [Members] extends [Names]
    ? true
    : false
  : false;
type Holds<Condition extends true> = Condition;
export type CommandsCoverVocabulary = Holds<
  Covers<CommandName, PaymentCommand['type']>
>;
export type EventsCoverVocabulary = Holds<
  Covers<EventName, PaymentEvent['type']>
>;
