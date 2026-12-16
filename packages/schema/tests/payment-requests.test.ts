import { describe, expect, test } from 'bun:test';
import {
  initiatePaymentRequestSchema,
  listOrderPaymentsRequestSchema,
  requestCaptureRequestSchema,
  requestRefundRequestSchema,
} from '../index.ts';

const occurredAt = '2026-03-01T11:00:00+01:00';

describe('payment request schemas', () => {
  test('parse a capture request into the core command', () => {
    const parsed = requestCaptureRequestSchema.parse({
      pathParameters: { paymentId: 'payment-1' },
      headers: { 'Idempotency-Key': 'key-1' },
      body: '{"amount":4000}',
      occurredAt,
      httpMethod: 'POST',
    });

    expect(parsed).toEqual({
      idempotencyKey: 'key-1',
      command: {
        type: 'request_capture',
        paymentId: 'payment-1',
        occurredAt: '2026-03-01T10:00:00.000Z',
        amount: 4_000,
      },
    });
  });

  test('find the idempotency key in any case', () => {
    const parsed = requestRefundRequestSchema.parse({
      pathParameters: { paymentId: 'payment-1' },
      headers: { 'idempotency-key': 'key-1' },
      body: '{"amount":1000}',
      occurredAt,
      refundId: 'refund-1',
    });

    expect(parsed.idempotencyKey).toBe('key-1');
    expect(parsed.command.refundId).toBe('refund-1');
  });

  test.each([
    ['no idempotency key', {}, '{"amount":4000}'],
    ['a body that is not JSON', { 'Idempotency-Key': 'key-1' }, 'amount=4000'],
    ['a fractional amount', { 'Idempotency-Key': 'key-1' }, '{"amount":40.5}'],
    ['an unknown field', { 'Idempotency-Key': 'key-1' }, '{"amount":40,"x":1}'],
  ])('refuse a capture request with %s', (_case, headers, body) => {
    const parsed = requestCaptureRequestSchema.safeParse({
      pathParameters: { paymentId: 'payment-1' },
      headers,
      body,
      occurredAt,
    });

    expect(parsed.success).toBe(false);
  });

  test('parse an initiation for each method', () => {
    const card = initiatePaymentRequestSchema.parse({
      headers: { 'Idempotency-Key': 'key-1' },
      body: '{"method":"card","orderId":"order-1","amount":5000,"currency":"GBP","cardToken":"tok-1"}',
    });
    const bankTransfer = initiatePaymentRequestSchema.safeParse({
      headers: { 'Idempotency-Key': 'key-1' },
      body: '{"method":"bank_transfer","orderId":"order-1","amount":5000,"currency":"GBP","cardToken":"tok-1"}',
    });

    expect(card.request).toMatchObject({ method: 'card', cardToken: 'tok-1' });
    expect(bankTransfer.success).toBe(false);
  });

  test('parse the order id of a list request', () => {
    expect(
      listOrderPaymentsRequestSchema.parse({
        queryStringParameters: { orderId: 'order-1' },
      }),
    ).toBe('order-1');
  });
});
