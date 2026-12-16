import { withDurableExecution } from '@aws/durable-execution-sdk-js';
import type { AcquirerClient } from '@payments/acquirer';
import { voidAuthorisationInputSchema } from '@payments/schema';
import { instrument } from '@payments/telemetry';
import type { DurableHandler } from '../durable.ts';
import {
  connectAcquirerFromEnvironment,
  onFirstInvocation,
  parseInput,
} from '../runtime.ts';
import {
  type RecordEffectContext,
  recordEffectContext,
  telemetry,
} from '../telemetry.ts';

export type VoidAuthorisationDeps = {
  readonly acquirer: Pick<AcquirerClient, 'voidAuthorisation'>;
  readonly record: RecordEffectContext;
};

// The payment is already cancelled, so releasing the reserved funds needs no command.
export const makeHandler =
  (deps: VoidAuthorisationDeps): DurableHandler =>
  async (event, context) => {
    const input = parseInput(voidAuthorisationInputSchema, event);
    deps.record({ paymentId: input.paymentId });

    await context.step('void-authorisation', () =>
      deps.acquirer.voidAuthorisation(input),
    );
  };

export const handler = instrument(
  telemetry,
  onFirstInvocation(() =>
    withDurableExecution(
      makeHandler({
        acquirer: connectAcquirerFromEnvironment(),
        record: recordEffectContext,
      }),
    ),
  ),
  { route: 'void-authorisation' },
);
