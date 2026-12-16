import {
  AssertionError,
  type PaymentContext,
  type PaymentEvent,
} from '@payments/core';
import { z } from 'zod';
import {
  currencySchema,
  identifierSchema,
  instantSchema,
  moneySchema,
  reasonSchema as reason,
} from './primitives.ts';
import type { Assert, Same } from './same.ts';

const contextFacts = {
  paymentId: identifierSchema,
  orderId: identifierSchema,
  amount: moneySchema,
  currency: currencySchema,
  initiatedAt: instantSchema,
  expiresAt: instantSchema,
};

export const paymentContextSchema = z.discriminatedUnion('method', [
  z.strictObject({
    ...contextFacts,
    method: z.literal('card'),
    cardToken: identifierSchema,
  }),
  z.strictObject({
    ...contextFacts,
    method: z.literal('bank_transfer'),
    transferReference: identifierSchema,
  }),
]);

export type PaymentContextMatchesCore = Assert<
  Same<z.infer<typeof paymentContextSchema>, PaymentContext>
>;

const later = { occurredAt: instantSchema };
const amount = { amount: moneySchema };
const refundId = { refundId: identifierSchema };

// Parses every event the store reads back, so a corrupt item never reaches the core.
export const paymentEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('payment_initiated'),
    context: paymentContextSchema,
  }),
  z.strictObject({
    ...later,
    type: z.literal('authorisation_confirmed'),
    authorisedAmount: moneySchema,
    acquirerReference: identifierSchema,
  }),
  z.strictObject({
    ...later,
    type: z.literal('authorisation_declined'),
    declineReason: reason,
  }),
  z.strictObject({ ...later, ...amount, type: z.literal('capture_requested') }),
  z.strictObject({ ...later, ...amount, type: z.literal('capture_confirmed') }),
  z.strictObject({
    ...later,
    type: z.literal('capture_failed'),
    captureFailureReason: reason,
  }),
  z.strictObject({ ...later, ...amount, type: z.literal('funds_received') }),
  z.strictObject({ ...later, type: z.literal('settlement_confirmed') }),
  z.strictObject({ ...later, type: z.literal('payment_cancelled') }),
  z.strictObject({ ...later, type: z.literal('payment_expired') }),
  z.strictObject({
    ...later,
    ...refundId,
    ...amount,
    type: z.literal('refund_requested'),
  }),
  z.strictObject({
    ...later,
    ...refundId,
    type: z.literal('refund_confirmed'),
  }),
  z.strictObject({
    ...later,
    ...refundId,
    type: z.literal('refund_failed'),
    failureReason: reason,
  }),
]);

export type PaymentEventMatchesCore = Assert<
  Same<z.infer<typeof paymentEventSchema>, PaymentEvent>
>;

// Only the store writes events, so one that fails its schema is a corrupt stream, not bad input.
export const parsePaymentEvent = (value: unknown): PaymentEvent => {
  const parsed = paymentEventSchema.safeParse(value);
  if (!parsed.success)
    throw new AssertionError(
      'Payment stream is corrupt: an event fails its schema',
    );
  return parsed.data;
};
