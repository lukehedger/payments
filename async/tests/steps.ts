import type { Duration } from '@aws/durable-execution-sdk-js';
import type { LaterPaymentCommand, Payments } from '@payments/gate';
import type { DurableSteps } from '../durable.ts';

export const EXECUTION =
  'arn:aws:lambda:eu-west-2:000000000000:function:f:1/durable-execution/payment-1-1';
export const NOW = new Date('2026-03-01T10:00:00.000Z');

// Runs each step at once and records what the handler checkpointed, in order.
export const fakeSteps = (): DurableSteps & {
  readonly log: string[];
  readonly waits: Duration[];
} => {
  const log: string[] = [];
  const waits: Duration[] = [];

  return {
    log,
    waits,
    executionContext: { durableExecutionArn: EXECUTION },
    step: async (name, work) => {
      log.push(name);
      return work();
    },
    wait: async (name, duration) => {
      log.push(name);
      waits.push(duration);
    },
  };
};

type Sent = { readonly command: LaterPaymentCommand; readonly key: string };

const state: Awaited<ReturnType<Payments['read']>> = {
  context: {
    paymentId: 'payment-1',
    orderId: 'order-1',
    amount: 5_000,
    currency: 'GBP',
    method: 'card',
    cardToken: 'tok-1',
    initiatedAt: '2026-03-01T10:00:00.000Z',
    expiresAt: '2026-03-08T10:00:00.000Z',
  },
  status: 'authorised',
  authorisedAmount: 5_000,
  capturedAmount: 0,
  refunds: [],
  acquirerReference: 'acq-1',
  declineReason: undefined,
  captureFailureReason: undefined,
};

// The durable functions never read the state the binding answers with.
export const fakePayments = (
  execute?: Payments['execute'],
): Pick<Payments, 'execute'> & { readonly sent: Sent[] } => {
  const sent: Sent[] = [];

  return {
    sent,
    execute: async (command, key) => {
      sent.push({ command, key });
      if (execute !== undefined) return execute(command, key);
      return { state, events: [] };
    },
  };
};

export const ignoreContext = (): void => undefined;
