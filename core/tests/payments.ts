import {
  decide,
  evolve,
  type BankTransferPaymentContext,
  type CardPaymentContext,
  type Decision,
  type PaymentCommand,
  type PaymentEvent,
  type PaymentState,
} from '../index.ts';

export const PAYMENT_ID = 'payment-1';
export const AMOUNT = 10_000;
export const INITIATED_AT = '2026-01-01T00:00:00.000Z';
export const BEFORE_EXPIRY = '2026-01-02T00:00:00.000Z';
export const EXPIRES_AT = '2026-01-08T00:00:00.000Z';
export const AFTER_EXPIRY = '2026-01-16T00:00:00.000Z';

export const cardContext: CardPaymentContext = {
  paymentId: PAYMENT_ID,
  orderId: 'order-1',
  amount: AMOUNT,
  currency: 'GBP',
  method: 'card',
  cardToken: 'card-token-1',
  initiatedAt: INITIATED_AT,
  expiresAt: EXPIRES_AT,
};

export const bankTransferContext: BankTransferPaymentContext = {
  paymentId: PAYMENT_ID,
  orderId: 'order-1',
  amount: AMOUNT,
  currency: 'GBP',
  method: 'bank_transfer',
  transferReference: 'PAY-REF-1',
  initiatedAt: INITIATED_AT,
  expiresAt: '2026-01-15T00:00:00.000Z',
};

const later = { paymentId: PAYMENT_ID, occurredAt: BEFORE_EXPIRY } as const;

export const commands = {
  initiateCard: { type: 'initiate_payment', context: cardContext },
  initiateBankTransfer: {
    type: 'initiate_payment',
    context: bankTransferContext,
  },
  confirmAuthorisation: {
    ...later,
    type: 'confirm_authorisation',
    authorisedAmount: AMOUNT,
    acquirerReference: 'acquirer-1',
  },
  declineAuthorisation: {
    ...later,
    type: 'decline_authorisation',
    declineReason: 'insufficient_funds',
  },
  requestCapture: { ...later, type: 'request_capture', amount: AMOUNT },
  confirmCapture: { ...later, type: 'confirm_capture', amount: AMOUNT },
  failCapture: {
    ...later,
    type: 'fail_capture',
    captureFailureReason: 'acquirer_timeout',
  },
  confirmFundsReceived: {
    ...later,
    type: 'confirm_funds_received',
    amount: AMOUNT,
  },
  confirmSettlement: { ...later, type: 'confirm_settlement' },
  cancelPayment: { ...later, type: 'cancel_payment' },
  expirePayment: {
    paymentId: PAYMENT_ID,
    occurredAt: AFTER_EXPIRY,
    type: 'expire_payment',
  },
  requestRefund: {
    ...later,
    type: 'request_refund',
    refundId: 'refund-1',
    amount: 4_000,
  },
  confirmRefund: { ...later, type: 'confirm_refund', refundId: 'refund-1' },
  failRefund: {
    ...later,
    type: 'fail_refund',
    refundId: 'refund-1',
    failureReason: 'card_closed',
  },
} as const satisfies Record<string, PaymentCommand>;

export const apply = (
  state: PaymentState | undefined,
  decision: Decision<PaymentEvent>,
): PaymentState | undefined =>
  decision.outcome === 'approved'
    ? decision.events.reduce<PaymentState | undefined>(evolve, state)
    : state;

// Runs a history the way the gate does and fails on the first rejection, so a test starts from a real state.
export const stateAfter = (
  history: readonly PaymentCommand[],
): PaymentState => {
  const state = history.reduce<PaymentState | undefined>((current, command) => {
    const decision = decide(current, command);
    if (decision.outcome === 'rejected')
      throw new Error(
        `Setup rejected ${command.type}: ${decision.rejection.reason}`,
      );
    return apply(current, decision);
  }, undefined);
  if (state === undefined) throw new Error('Setup produced no state');

  return state;
};

export const states = {
  authorising: () => stateAfter([commands.initiateCard]),
  awaitingFunds: () => stateAfter([commands.initiateBankTransfer]),
  authorised: () =>
    stateAfter([commands.initiateCard, commands.confirmAuthorisation]),
  capturing: () =>
    stateAfter([
      commands.initiateCard,
      commands.confirmAuthorisation,
      commands.requestCapture,
    ]),
  captured: () =>
    stateAfter([
      commands.initiateCard,
      commands.confirmAuthorisation,
      commands.requestCapture,
      commands.confirmCapture,
    ]),
  settled: () =>
    stateAfter([
      commands.initiateCard,
      commands.confirmAuthorisation,
      commands.requestCapture,
      commands.confirmCapture,
      commands.confirmSettlement,
    ]),
  declined: () =>
    stateAfter([commands.initiateCard, commands.declineAuthorisation]),
  cancelled: () =>
    stateAfter([commands.initiateBankTransfer, commands.cancelPayment]),
  expired: () =>
    stateAfter([commands.initiateBankTransfer, commands.expirePayment]),
};
