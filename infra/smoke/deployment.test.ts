import { describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { signRequest } from './sigv4.ts';

const requireEnvironment = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(
      `Environment variable ${name} is not set. Set it before you run the smoke tests.`,
    );
  }

  return value;
};

const apiUrl = requireEnvironment('PAYMENTS_API_URL');
const region = requireEnvironment('AWS_REGION');
const cardToken = requireEnvironment('ACQUIRER_SANDBOX_CARD_TOKEN');
const credentials = {
  accessKeyId: requireEnvironment('AWS_ACCESS_KEY_ID'),
  secretAccessKey: requireEnvironment('AWS_SECRET_ACCESS_KEY'),
  sessionToken: process.env['AWS_SESSION_TOKEN'],
};

const urlOf = (path: string): URL =>
  new URL(
    path.replace(/^\//, ''),
    apiUrl.endsWith('/') ? apiUrl : `${apiUrl}/`,
  );

// The fields of a command answer and a read that the smoke tests follow.
const answerSchema = z.object({ paymentId: z.string(), status: z.string() });

// Calls the API as the caller whose credentials the pipeline set, such as the order service.
const callAsCaller = async (
  method: 'GET' | 'POST',
  path: string,
  body?: object,
): Promise<{ status: number; answer: z.infer<typeof answerSchema> }> => {
  const url = urlOf(path);
  const text = body === undefined ? '' : JSON.stringify(body);
  const headers = signRequest({
    method,
    url,
    headers:
      method === 'POST'
        ? {
            'content-type': 'application/json',
            'idempotency-key': randomUUID(),
          }
        : {},
    body: text,
    region,
    service: 'execute-api',
    credentials,
    signedAt: new Date(),
  });
  const response = await fetch(url, {
    method,
    headers,
    ...(method === 'POST' ? { body: text } : {}),
  });

  const answer: unknown = await response.json();
  expect(response.status).toBeLessThan(300);

  return { status: response.status, answer: answerSchema.parse(answer) };
};

const statusAfterAuthorising = async (paymentId: string): Promise<string> => {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const { answer } = await callAsCaller('GET', `/payments/${paymentId}`);
    if (answer.status !== 'authorising') return answer.status;
    await Bun.sleep(2_000);
  }

  return 'authorising';
};

describe('the deployed payments API', () => {
  test('refuses an unsigned read', async () => {
    const response = await fetch(urlOf('/payments/smoke-test'));

    expect(response.status).toBe(403);
  });

  test('rejects an unsigned acquirer notification', async () => {
    const response = await fetch(urlOf('/acquirer/notifications'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });

    expect(response.status).toBe(401);
  });

  test('authorises a card payment with the acquirer sandbox, then cancels it', async () => {
    const initiated = await callAsCaller('POST', '/payments', {
      method: 'card',
      orderId: `smoke-test-${randomUUID()}`,
      amount: 100,
      currency: 'GBP',
      cardToken,
    });
    expect(initiated.status).toBe(202);
    const { paymentId } = initiated.answer;

    expect(await statusAfterAuthorising(paymentId)).toBe('authorised');

    const cancelled = await callAsCaller(
      'POST',
      `/payments/${paymentId}/cancel`,
      {},
    );
    expect(cancelled.status).toBe(202);
    expect(cancelled.answer.status).toBe('cancelled');
  }, 90_000);
});
