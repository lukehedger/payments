import { z } from 'zod';
import {
  currencySchema,
  identifierSchema,
  instantSchema,
} from './primitives.ts';

const amountSchema = z.int().nonnegative();

// Version 1 of the contract with the order and finance services. DOMAIN.md section 7 says how it may change.
export const publishedPaymentEventSchema = z.strictObject({
  detailType: z.enum([
    'payment.authorised',
    'payment.declined',
    'payment.captured',
    'payment.settled',
    'payment.cancelled',
    'payment.expired',
    'refund.confirmed',
    'refund.failed',
  ]),
  detail: z.strictObject({
    schemaVersion: z.literal(1),
    // The payment id and the sequence of the event, so a consumer can drop a repeat.
    eventId: identifierSchema,
    occurredAt: instantSchema,
    paymentId: identifierSchema,
    orderId: identifierSchema,
    method: z.enum(['card', 'bank_transfer']),
    currency: currencySchema,
    amount: amountSchema,
    authorisedAmount: amountSchema,
    capturedAmount: amountSchema,
    refundedAmount: amountSchema,
    refundId: identifierSchema.optional(),
  }),
});

export type PublishedPaymentEvent = z.infer<typeof publishedPaymentEventSchema>;
