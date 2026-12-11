import { afterEach, describe, expect, test } from 'bun:test';
import { channel } from 'node:diagnostics_channel';
import {
  type ClientRequest,
  createServer,
  request,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Context } from 'aws-lambda';
import { instrument } from '../index.ts';
import { fakeTelemetry } from './fake-telemetry.ts';
import {
  lambdaContext,
  neverReturns,
  orderEvent,
  sleep,
  succeed,
} from './invocation.ts';

// Bun can collect a channel that has subscribers, which drops the subscription, so the test holds the channels it publishes on.
const fetchCreated = channel('undici:request:create');
const fetchFinished = channel('undici:request:trailers');

let silentServer: Server | undefined;
let hungRequest: ClientRequest | undefined;

afterEach(() => {
  hungRequest?.destroy();
  silentServer?.closeAllConnections();
  silentServer?.close();
  hungRequest = undefined;
  silentServer = undefined;
});

// Accepts the connection and never answers, like a dependency that hangs.
const listenSilently = async (): Promise<number> => {
  const server = createServer(() => {});
  silentServer = server;
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Silent server has no port');
  }

  return address.port;
};

// Lambda's deadline lands 50ms after the invocation starts.
const DEADLINE_MARGIN_MS = 1_000;
const nearDeadline = (): Context => lambdaContext(1_050);

describe('instrument with a deadline margin', () => {
  test('writes the wide event before the Lambda deadline, naming the call still open', async () => {
    const port = await listenSilently();
    const fake = fakeTelemetry();
    const handler = async (): Promise<string> => {
      hungRequest = request(
        `http://127.0.0.1:${port}/configuration?session_token=secret`,
        {
          method: 'POST',
          headers: { 'x-amz-target': 'DynamoDB_20120810.PutItem' },
        },
      );
      hungRequest.on('error', () => {});
      hungRequest.end();
      return neverReturns();
    };

    void instrument(fake.telemetry, handler, {
      route: 'expire-orders',
      deadlineMarginMs: DEADLINE_MARGIN_MS,
    })(orderEvent, nearDeadline());
    await sleep(150);

    expect(fake.events).toHaveLength(1);
    expect(fake.events[0]).toMatchObject({
      level: 'error',
      message: 'invocation',
      keys: {
        outcome: 'timeout',
        open_calls: [
          {
            method: 'POST',
            host: '127.0.0.1',
            path: '/configuration',
            target: 'DynamoDB_20120810.PutItem',
            open_ms: expect.any(Number),
          },
        ],
      },
    });
  });

  test('names an open fetch and leaves out the ones that finished', async () => {
    const fake = fakeTelemetry();
    const handler = async (): Promise<string> => {
      const token = {
        origin: 'https://partner.example.com',
        method: 'POST',
        path: '/oauth/token',
      };
      const order = {
        origin: 'https://partner.example.com',
        method: 'POST',
        path: '/orders',
      };
      fetchCreated.publish({ request: token });
      fetchFinished.publish({ request: token });
      fetchCreated.publish({ request: order });
      return neverReturns();
    };

    void instrument(fake.telemetry, handler, {
      route: 'expire-orders',
      deadlineMarginMs: DEADLINE_MARGIN_MS,
    })(orderEvent, nearDeadline());
    await sleep(150);

    expect(fake.events[0]?.keys.open_calls).toEqual([
      {
        method: 'POST',
        host: 'partner.example.com',
        path: '/orders',
        open_ms: expect.any(Number),
      },
    ]);
  });

  test('writes one wide event when the handler returns after the deadline event', async () => {
    const fake = fakeTelemetry();
    const handler = async (): Promise<string> => {
      await sleep(150);
      return 'done';
    };

    await instrument(fake.telemetry, handler, {
      route: 'expire-orders',
      deadlineMarginMs: DEADLINE_MARGIN_MS,
    })(orderEvent, nearDeadline());

    expect(fake.events).toHaveLength(1);
    expect(fake.events[0]?.level).toBe('error');
  });

  test('writes the usual wide event when the handler returns in time', async () => {
    const fake = fakeTelemetry();

    await instrument(fake.telemetry, succeed, {
      route: 'expire-orders',
      deadlineMarginMs: DEADLINE_MARGIN_MS,
    })(orderEvent, nearDeadline());
    await sleep(150);

    expect(fake.events).toHaveLength(1);
    expect(fake.events[0]?.level).toBe('info');
  });
});
