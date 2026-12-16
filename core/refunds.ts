import type { Money, PaymentState, Refund, RefundStatus } from './payment.ts';

const sumOf = (refunds: readonly Refund[], status: RefundStatus): Money =>
  refunds
    .filter((refund) => refund.status === status)
    .reduce((total, refund) => total + refund.amount, 0);

export const refundedAmount = (state: PaymentState): Money =>
  sumOf(state.refunds, 'confirmed');

export const pendingRefundAmount = (state: PaymentState): Money =>
  sumOf(state.refunds, 'requested');

// A failed refund releases its amount, so only the confirmed and requested refunds hold part of the captured amount.
export const refundableAmount = (state: PaymentState): Money =>
  state.capturedAmount - refundedAmount(state) - pendingRefundAmount(state);

export const findRefund = (
  state: PaymentState,
  refundId: string,
): Refund | undefined =>
  state.refunds.find((refund) => refund.refundId === refundId);
