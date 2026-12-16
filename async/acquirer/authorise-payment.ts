import { withDurableExecution } from '@aws/durable-execution-sdk-js';
import type { AcquirerClient } from '@payments/acquirer';
import type { Payments } from '@payments/gate';
import { authorisePaymentInputSchema } from '@payments/schema';
import { instrument } from '@payments/telemetry';
import type { DurableHandler } from '../durable.ts';
import {
  connectAcquirerFromEnvironment,
  connectPaymentsFromEnvironment,
  onFirstInvocation,
  parseInput,
} from '../runtime.ts';
import {
  type RecordEffectContext,
  recordEffectContext,
  telemetry,
} from '../telemetry.ts';

export type AuthorisePaymentDeps = {
  readonly acquirer: Pick<AcquirerClient, 'authorise'>;
  readonly payments: Pick<Payments, 'execute'>;
  readonly clock: () => Date;
  readonly record: RecordEffectContext;
};

export const makeHandler =
  (deps: AuthorisePaymentDeps): DurableHandler =>
  async (event, context) => {
    const input = parseInput(authorisePaymentInputSchema, event);
    deps.record({ paymentId: input.paymentId });

    const response = await context.step('request-authorisation', () =>
      deps.acquirer.authorise(input),
    );
    deps.record({ acquirerOutcome: response.status });
    // The acquirer runs 3-D Secure first and reports the result in a notification.
    if (response.status === 'pending') return;

    await context.step('record-decline', async () => {
      await deps.payments.execute(
        {
          type: 'decline_authorisation',
          paymentId: input.paymentId,
          occurredAt: deps.clock().toISOString(),
          declineReason: response.reason,
        },
        context.executionContext.durableExecutionArn,
      );
    });
  };

export const handler = instrument(
  telemetry,
  onFirstInvocation(() =>
    withDurableExecution(
      makeHandler({
        acquirer: connectAcquirerFromEnvironment(),
        payments: connectPaymentsFromEnvironment(),
        clock: () => new Date(),
        record: recordEffectContext,
      }),
    ),
  ),
  { route: 'authorise-payment' },
);
