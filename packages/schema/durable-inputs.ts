import { z } from 'zod';
import {
  currencySchema,
  identifierSchema,
  instantSchema,
  moneySchema,
} from './primitives.ts';

// The input each durable function receives from the stream consumer. Each one carries the facts its acquirer call needs.
export const authorisePaymentInputSchema = z.strictObject({
  paymentId: identifierSchema,
  amount: moneySchema,
  currency: currencySchema,
  cardToken: identifierSchema,
});

export const capturePaymentInputSchema = z.strictObject({
  paymentId: identifierSchema,
  amount: moneySchema,
  currency: currencySchema,
});

export const voidAuthorisationInputSchema = z.strictObject({
  paymentId: identifierSchema,
});

export const refundPaymentInputSchema = z.strictObject({
  paymentId: identifierSchema,
  refundId: identifierSchema,
  amount: moneySchema,
  currency: currencySchema,
});

export const expirePaymentInputSchema = z.strictObject({
  paymentId: identifierSchema,
  expiresAt: instantSchema,
});

export type AuthorisePaymentInput = z.infer<typeof authorisePaymentInputSchema>;
export type CapturePaymentInput = z.infer<typeof capturePaymentInputSchema>;
export type VoidAuthorisationInput = z.infer<
  typeof voidAuthorisationInputSchema
>;
export type RefundPaymentInput = z.infer<typeof refundPaymentInputSchema>;
export type ExpirePaymentInput = z.infer<typeof expirePaymentInputSchema>;
