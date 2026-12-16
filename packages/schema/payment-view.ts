import { type PaymentState, refundedAmount, vocabulary } from '@payments/core';
import { z } from 'zod';
import {
  currencySchema,
  identifierSchema,
  instantSchema,
  reasonSchema,
} from './primitives.ts';

const amountSchema = z.int().nonnegative();
const statusSchema = z.enum(vocabulary.statuses);

// The read answer. It leaves out the card token, which no caller needs back.
export const paymentViewSchema = z.strictObject({
  paymentId: identifierSchema,
  orderId: identifierSchema,
  method: z.enum(['card', 'bank_transfer']),
  amount: amountSchema,
  currency: currencySchema,
  status: statusSchema,
  authorisedAmount: amountSchema,
  capturedAmount: amountSchema,
  refundedAmount: amountSchema,
  initiatedAt: instantSchema,
  expiresAt: instantSchema,
  transferReference: identifierSchema.optional(),
  acquirerReference: identifierSchema.optional(),
  declineReason: reasonSchema.optional(),
  captureFailureReason: reasonSchema.optional(),
  refunds: z.array(
    z.strictObject({
      refundId: identifierSchema,
      amount: amountSchema,
      status: z.enum(['requested', 'confirmed', 'failed']),
      failureReason: reasonSchema.optional(),
    }),
  ),
});

export type PaymentView = z.infer<typeof paymentViewSchema>;

export const toPaymentView = (state: PaymentState): PaymentView => {
  const { context } = state;

  return paymentViewSchema.parse({
    paymentId: context.paymentId,
    orderId: context.orderId,
    method: context.method,
    amount: context.amount,
    currency: context.currency,
    status: state.status,
    authorisedAmount: state.authorisedAmount,
    capturedAmount: state.capturedAmount,
    refundedAmount: refundedAmount(state),
    initiatedAt: context.initiatedAt,
    expiresAt: context.expiresAt,
    transferReference:
      context.method === 'bank_transfer'
        ? context.transferReference
        : undefined,
    acquirerReference: state.acquirerReference,
    declineReason: state.declineReason,
    captureFailureReason: state.captureFailureReason,
    refunds: state.refunds.map((refund) => ({ ...refund })),
  });
};

// The answer to a command, once the gate has persisted the decision.
export const commandAnswerSchema = z.strictObject({
  paymentId: identifierSchema,
  status: statusSchema,
  transferReference: identifierSchema.optional(),
  refundId: identifierSchema.optional(),
});

export type CommandAnswer = z.infer<typeof commandAnswerSchema>;
