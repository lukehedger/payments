import { describe, expect, test } from 'bun:test';
import { DecisionRejectedError } from '@payments/errors';
import { instrument } from '../index.ts';
import { fakeTelemetry } from './fake-telemetry.ts';
import { lambdaContext, orderEvent, succeed } from './invocation.ts';

const route = 'expire-orders';

const assertionFailure = (): Error => {
  const failure = new Error('Balance is negative after the command');
  failure.name = 'AssertionError';
  return failure;
};

describe('instrument', () => {
  test('emits one info wide event carrying the invocation context', async () => {
    const fake = fakeTelemetry();

    await instrument(fake.telemetry, succeed, { route })(
      orderEvent,
      lambdaContext(),
    );

    expect(fake.events).toHaveLength(1);
    expect(fake.events[0]).toMatchObject({
      level: 'info',
      message: 'invocation',
      keys: {
        route,
        request_id: 'lambda-request-1',
        outcome: 'success',
      },
    });
  });

  test('takes the outcome of a returned value from outcomeOf', async () => {
    const fake = fakeTelemetry();
    const respond = async (): Promise<{ readonly statusCode: number }> => ({
      statusCode: 404,
    });

    await instrument(fake.telemetry, respond, {
      route,
      outcomeOf: ({ statusCode }) =>
        statusCode >= 400 ? 'client_error' : 'success',
    })(orderEvent, lambdaContext());

    expect(fake.events[0]?.keys.outcome).toBe('client_error');
  });

  test('records a thrown failed assertion as assertion_failed', async () => {
    const fake = fakeTelemetry();
    const handler = async (): Promise<string> => {
      throw assertionFailure();
    };

    await instrument(fake.telemetry, handler, { route })(
      orderEvent,
      lambdaContext(),
    ).catch(() => {});

    expect(fake.events[0]?.keys.outcome).toBe('assertion_failed');
  });

  test('classifies a thrown domain error through the errors package', async () => {
    const fake = fakeTelemetry();
    const handler = async (): Promise<string> => {
      throw new DecisionRejectedError(
        'closed-order-is-final',
        'The order is closed',
      );
    };

    await instrument(fake.telemetry, handler, { route })(
      orderEvent,
      lambdaContext(),
    ).catch(() => {});

    expect(fake.events[0]?.keys.outcome).toBe('client_error');
  });

  test('annotates the trace inside the handler subsegment', async () => {
    const fake = fakeTelemetry();

    await instrument(fake.telemetry, succeed, { route })(
      orderEvent,
      lambdaContext(),
    );

    expect(Object.fromEntries(fake.annotations)).toEqual({
      route,
      outcome: 'success',
    });
  });

  test('keeps keys the handler recorded on the wide event', async () => {
    const fake = fakeTelemetry();
    const handler = async (): Promise<string> => {
      fake.telemetry.logger.appendKeys({ order_id: 'order-1' });
      return 'done';
    };

    await instrument(fake.telemetry, handler, { route })(
      orderEvent,
      lambdaContext(),
    );

    expect(fake.events[0]?.keys.order_id).toBe('order-1');
  });

  test('a throwing handler emits an error wide event and rethrows', async () => {
    const fake = fakeTelemetry();
    const failure = new Error('Order store unavailable');
    const handler = async (): Promise<string> => {
      throw failure;
    };

    await expect(
      instrument(fake.telemetry, handler, { route })(
        orderEvent,
        lambdaContext(),
      ),
    ).rejects.toBe(failure);

    expect(fake.events).toHaveLength(1);
    expect(fake.events[0]).toMatchObject({
      level: 'error',
      message: 'invocation',
      error: failure,
      keys: { outcome: 'server_error' },
    });
  });

  test('classifies a thrown timeout, including one wrapped as a cause, as timeout', async () => {
    const fake = fakeTelemetry();
    const handler = async (): Promise<string> => {
      throw new Error('Partner call failed', {
        cause: new DOMException('The operation was aborted', 'AbortError'),
      });
    };

    await instrument(fake.telemetry, handler, { route })(
      orderEvent,
      lambdaContext(),
    ).catch(() => {});

    expect(fake.events[0]?.keys.outcome).toBe('timeout');
  });

  test('flushes metrics whether the handler returns or throws', async () => {
    const fake = fakeTelemetry();
    const failing = async (): Promise<string> => {
      throw new Error('Order store unavailable');
    };

    await instrument(fake.telemetry, succeed, { route })(
      orderEvent,
      lambdaContext(),
    );
    await instrument(fake.telemetry, failing, { route })(
      orderEvent,
      lambdaContext(),
    ).catch(() => {});

    expect(fake.flushes()).toBe(2);
  });

  test('resets keys a previous invocation left in a warm container', async () => {
    const fake = fakeTelemetry();
    fake.telemetry.logger.appendKeys({ order_id: 'previous-order' });
    fake.telemetry.metrics.addDimensions({ channel: 'web' });

    await instrument(fake.telemetry, succeed, { route })(
      orderEvent,
      lambdaContext(),
    );

    expect(fake.events[0]?.keys).not.toHaveProperty('order_id');
    expect(fake.dimensionSets).not.toContainEqual({ channel: 'web' });
  });
});
