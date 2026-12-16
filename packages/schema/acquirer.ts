import type {
  ConfirmAuthorisation,
  ConfirmFundsReceived,
  ConfirmRefund,
  ConfirmSettlement,
  DeclineAuthorisation,
  FailRefund,
} from '@payments/core';
import { z } from 'zod';
import {
  identifierSchema,
  instantSchema,
  jsonBodySchema,
  moneySchema,
  reasonSchema,
} from './primitives.ts';
import type { Assert, Same } from './same.ts';

// The acquirer owns this contract. Plain objects drop the fields it adds, so a new field never breaks a notification.
const notificationFacts = {
  id: identifierSchema,
  occurredAt: instantSchema,
};
const cardFacts = { ...notificationFacts, merchantReference: identifierSchema };

const acquirerNotificationBodySchema = z.discriminatedUnion('type', [
  z.object({
    ...cardFacts,
    type: z.literal('authorisation.approved'),
    amount: moneySchema,
    acquirerReference: identifierSchema,
  }),
  z.object({
    ...cardFacts,
    type: z.literal('authorisation.declined'),
    reason: reasonSchema,
  }),
  z.object({
    ...notificationFacts,
    type: z.literal('transfer.received'),
    transferReference: identifierSchema,
    amount: moneySchema,
  }),
  z.object({ ...cardFacts, type: z.literal('settlement.paid') }),
  z.object({
    ...cardFacts,
    type: z.literal('refund.succeeded'),
    refundReference: identifierSchema,
  }),
  z.object({
    ...cardFacts,
    type: z.literal('refund.failed'),
    refundReference: identifierSchema,
    reason: reasonSchema,
  }),
]);

type AcquirerNotificationBody = z.infer<typeof acquirerNotificationBodySchema>;

// The merchant reference of a card notification is the payment id, and the refund reference is the refund id.
const commandOf = (notification: AcquirerNotificationBody) => {
  const { occurredAt } = notification;
  switch (notification.type) {
    case 'authorisation.approved':
      return {
        type: 'confirm_authorisation' as const,
        paymentId: notification.merchantReference,
        occurredAt,
        authorisedAmount: notification.amount,
        acquirerReference: notification.acquirerReference,
      };
    case 'authorisation.declined':
      return {
        type: 'decline_authorisation' as const,
        paymentId: notification.merchantReference,
        occurredAt,
        declineReason: notification.reason,
      };
    case 'transfer.received':
      return {
        type: 'confirm_funds_received' as const,
        transferReference: notification.transferReference,
        occurredAt,
        amount: notification.amount,
      };
    case 'settlement.paid':
      return {
        type: 'confirm_settlement' as const,
        paymentId: notification.merchantReference,
        occurredAt,
      };
    case 'refund.succeeded':
      return {
        type: 'confirm_refund' as const,
        paymentId: notification.merchantReference,
        occurredAt,
        refundId: notification.refundReference,
      };
    case 'refund.failed':
      return {
        type: 'fail_refund' as const,
        paymentId: notification.merchantReference,
        occurredAt,
        refundId: notification.refundReference,
        failureReason: notification.reason,
      };
    default: {
      const unhandled: never = notification;
      throw new Error(`Unhandled acquirer notification ${typeof unhandled}`);
    }
  }
};

export const acquirerNotificationSchema = z
  .object({ body: jsonBodySchema(acquirerNotificationBodySchema) })
  .transform(({ body }) => ({
    notificationId: body.id,
    command: commandOf(body),
  }));

// A bank transfer notification names the transfer reference, which the binding of the gate resolves to the payment.
type FundsReceivedByReference = Omit<ConfirmFundsReceived, 'paymentId'> & {
  readonly transferReference: string;
};
type NotificationCommand =
  | ConfirmAuthorisation
  | DeclineAuthorisation
  | FundsReceivedByReference
  | ConfirmSettlement
  | ConfirmRefund
  | FailRefund;

export type AcquirerNotificationMatchesCore = Assert<
  Same<
    z.infer<typeof acquirerNotificationSchema>['command'],
    NotificationCommand
  >
>;

export const authorisationResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('declined'), reason: reasonSchema }),
]);

export const captureResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('captured'), amount: moneySchema }),
  z.object({ status: z.literal('failed'), reason: reasonSchema }),
]);

export const refundResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('failed'), reason: reasonSchema }),
]);

export type AuthorisationResponse = z.infer<typeof authorisationResponseSchema>;
export type CaptureResponse = z.infer<typeof captureResponseSchema>;
export type RefundResponse = z.infer<typeof refundResponseSchema>;
