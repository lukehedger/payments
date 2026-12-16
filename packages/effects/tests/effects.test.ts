import { describe, expect, test } from 'bun:test';
import { IntegrationError } from '@payments/errors';
import { createDurableStarter, createEventPublisher } from '../index.ts';

describe('effects', () => {
  test('starts a named durable execution with its input', async () => {
    const sent: unknown[] = [];
    const start = createDurableStarter({
      client: {
        send: async (command: unknown) => {
          sent.push(command);
          return { StatusCode: 202, $metadata: {} };
        },
      },
    });

    await start({
      functionName: 'capture-payment:live',
      executionName: 'payment-1-3',
      input: { paymentId: 'payment-1', amount: 4_000 },
    });

    expect(sent).toMatchObject([
      {
        input: {
          FunctionName: 'capture-payment:live',
          InvocationType: 'Event',
          DurableExecutionName: 'payment-1-3',
        },
      },
    ]);
  });

  test('raises an IntegrationError when an event fails to publish', async () => {
    const publish = createEventPublisher({
      busName: 'payment-events',
      source: 'payments',
      client: { send: async () => ({ FailedEntryCount: 1, $metadata: {} }) },
    });

    const published = publish({
      detailType: 'payment.captured',
      detail: { paymentId: 'payment-1' },
    });

    await expect(published).rejects.toBeInstanceOf(IntegrationError);
  });
});
