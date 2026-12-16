import type { Duration } from '@aws/durable-execution-sdk-js';

// The part of the durable context a handler uses, so a test passes an inline fake.
export type DurableSteps = {
  readonly executionContext: { readonly durableExecutionArn: string };
  readonly step: <Output>(
    name: string,
    work: () => Promise<Output>,
  ) => PromiseLike<Output>;
  readonly wait: (name: string, duration: Duration) => PromiseLike<void>;
};

// The durable execution replays the handler from its checkpoints, so all I/O and every clock read sits inside a step.
export type DurableHandler = (
  event: unknown,
  context: DurableSteps,
) => Promise<void>;
