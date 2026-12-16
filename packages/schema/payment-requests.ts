import type {
  BankTransferPaymentContext,
  CancelPayment,
  CardPaymentContext,
  RequestCapture,
  RequestRefund,
} from '@payments/core';
import { z } from 'zod';
import {
  currencySchema,
  identifierSchema,
  idempotencyKeySchema,
  instantSchema,
  jsonBodySchema,
  moneySchema,
} from './primitives.ts';
import type { Assert, Same } from './same.ts';

// API Gateway passes header names as the caller sent them, so the lookup ignores case.
const idempotencyKeyHeaderSchema = z
  .record(z.string(), z.string().optional())
  .nullish()
  .transform(
    (headers) =>
      Object.entries(headers ?? {}).find(
        ([name]) => name.toLowerCase() === 'idempotency-key',
      )?.[1],
  )
  .pipe(idempotencyKeySchema);

const paymentPathSchema = z.object({ paymentId: identifierSchema });

const cardRequestSchema = z.strictObject({
  method: z.literal('card'),
  orderId: identifierSchema,
  amount: moneySchema,
  currency: currencySchema,
  cardToken: identifierSchema,
});

const bankTransferRequestSchema = z.strictObject({
  method: z.literal('bank_transfer'),
  orderId: identifierSchema,
  amount: moneySchema,
  currency: currencySchema,
});

export const initiatePaymentRequestSchema = z
  .object({
    headers: idempotencyKeyHeaderSchema,
    body: jsonBodySchema(
      z.discriminatedUnion('method', [
        cardRequestSchema,
        bankTransferRequestSchema,
      ]),
    ),
  })
  .transform(({ headers, body }) => ({
    idempotencyKey: headers,
    request: body,
  }));

// The shell generates the payment id, the transfer reference and both times.
type Generated = 'paymentId' | 'initiatedAt' | 'expiresAt';
type InitiatePaymentRequest =
  | Omit<CardPaymentContext, Generated>
  | Omit<BankTransferPaymentContext, Generated | 'transferReference'>;

export type InitiatePaymentRequestMatchesCore = Assert<
  Same<
    z.infer<typeof initiatePaymentRequestSchema>['request'],
    InitiatePaymentRequest
  >
>;

export const requestCaptureRequestSchema = z
  .object({
    pathParameters: paymentPathSchema,
    headers: idempotencyKeyHeaderSchema,
    body: jsonBodySchema(z.strictObject({ amount: moneySchema })),
    occurredAt: instantSchema,
  })
  .transform(({ pathParameters, headers, body, occurredAt }) => ({
    idempotencyKey: headers,
    command: {
      type: 'request_capture' as const,
      paymentId: pathParameters.paymentId,
      occurredAt,
      amount: body.amount,
    },
  }));

export type RequestCaptureRequestMatchesCore = Assert<
  Same<z.infer<typeof requestCaptureRequestSchema>['command'], RequestCapture>
>;

export const cancelPaymentRequestSchema = z
  .object({
    pathParameters: paymentPathSchema,
    headers: idempotencyKeyHeaderSchema,
    body: jsonBodySchema(z.strictObject({})),
    occurredAt: instantSchema,
  })
  .transform(({ pathParameters, headers, occurredAt }) => ({
    idempotencyKey: headers,
    command: {
      type: 'cancel_payment' as const,
      paymentId: pathParameters.paymentId,
      occurredAt,
    },
  }));

export type CancelPaymentRequestMatchesCore = Assert<
  Same<z.infer<typeof cancelPaymentRequestSchema>['command'], CancelPayment>
>;

export const requestRefundRequestSchema = z
  .object({
    pathParameters: paymentPathSchema,
    headers: idempotencyKeyHeaderSchema,
    body: jsonBodySchema(z.strictObject({ amount: moneySchema })),
    occurredAt: instantSchema,
    refundId: identifierSchema,
  })
  .transform(({ pathParameters, headers, body, occurredAt, refundId }) => ({
    idempotencyKey: headers,
    command: {
      type: 'request_refund' as const,
      paymentId: pathParameters.paymentId,
      occurredAt,
      refundId,
      amount: body.amount,
    },
  }));

export type RequestRefundRequestMatchesCore = Assert<
  Same<z.infer<typeof requestRefundRequestSchema>['command'], RequestRefund>
>;

export const readPaymentRequestSchema = z
  .object({ pathParameters: paymentPathSchema })
  .transform(({ pathParameters }) => pathParameters.paymentId);

export const listOrderPaymentsRequestSchema = z
  .object({ queryStringParameters: z.object({ orderId: identifierSchema }) })
  .transform(({ queryStringParameters }) => queryStringParameters.orderId);
