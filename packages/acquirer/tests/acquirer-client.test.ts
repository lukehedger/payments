import { describe, expect, test } from 'bun:test';
import { IntegrationError } from '@payments/errors';
import { createAcquirerClient, type Fetch } from '../index.ts';

type Call = { readonly url: string; readonly init: RequestInit };

const clientAnswering = (status: number, body: unknown) => {
  const calls: Call[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  const client = createAcquirerClient({
    baseUrl: 'https://acquirer.test',
    apiKey: async () => 'api-key',
    fetch,
  });

  return { client, calls };
};

describe('acquirer client', () => {
  test('captures with the payment id as the idempotency key', async () => {
    const { client, calls } = clientAnswering(200, {
      status: 'captured',
      amount: 4_000,
    });

    const response = await client.capture({
      paymentId: 'payment-1',
      amount: 4_000,
      currency: 'GBP',
    });

    expect(response).toEqual({ status: 'captured', amount: 4_000 });
    expect(calls[0]?.url).toBe(
      'https://acquirer.test/authorisations/payment-1/captures',
    );
    expect(calls[0]?.init.headers).toMatchObject({
      authorization: 'Bearer api-key',
      'idempotency-key': 'payment-1',
    });
  });

  test('refunds with the refund id as the idempotency key', async () => {
    const { client, calls } = clientAnswering(202, { status: 'pending' });

    await client.refund({
      paymentId: 'payment-1',
      refundId: 'refund-1',
      amount: 1_000,
      currency: 'GBP',
    });

    expect(calls[0]?.init.headers).toMatchObject({
      'idempotency-key': 'refund-1',
    });
  });

  test.each([
    ['an error status', 500, { status: 'pending' }],
    ['an unexpected body', 200, { status: 'maybe' }],
  ])('raises an IntegrationError for %s', async (_case, status, body) => {
    const { client } = clientAnswering(status, body);

    const authorise = client.authorise({
      paymentId: 'payment-1',
      amount: 1,
      currency: 'GBP',
      cardToken: 'tok-1',
    });

    await expect(authorise).rejects.toBeInstanceOf(IntegrationError);
  });
});
