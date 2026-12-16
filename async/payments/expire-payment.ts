import { withDurableExecution } from '@aws/durable-execution-sdk-js';
import { DecisionRejectedError } from '@payments/errors';
import type { Payments } from '@payments/gate';
import { expirePaymentInputSchema } from '@payments/schema';
import { instrument } from '@payments/telemetry';
import type { DurableHandler } from '../durable.ts';
import {
  connectPaymentsFromEnvironment,
  onFirstInvocation,
  parseInput,
} from '../runtime.ts';
import {
  type RecordEffectContext,
  recordEffectContext,
  telemetry,
} from '../telemetry.ts';

export type ExpirePaymentDeps = {
  readonly payments: Pick<Payments, 'execute'>;
  readonly clock: () => Date;
  readonly record: RecordEffectContext;
};

// One second past the expiry, so a clock a little behind the one that set it still reaches the expiry.
const MARGIN_SECONDS = 1;

// The decider rejects an expiry once the payment has moved on, so the timer needs no cancellation.
const hasMovedOn = (error: unknown): boolean =>
  error instanceof DecisionRejectedError && error.code !== 'expiry-not-reached';

export const makeHandler =
  (deps: ExpirePaymentDeps): DurableHandler =>
  async (event, context) => {
    const input = parseInput(expirePaymentInputSchema, event);
    deps.record({ paymentId: input.paymentId });

    const seconds = await context.step('time-to-expiry', async () =>
      Math.max(
        MARGIN_SECONDS,
        Math.ceil(
          (Date.parse(input.expiresAt) - deps.clock().getTime()) / 1000,
        ) + MARGIN_SECONDS,
      ),
    );
    await context.wait('until-expiry', { seconds });

    await context.step('expire', async () => {
      await deps.payments
        .execute(
          {
            type: 'expire_payment',
            paymentId: input.paymentId,
            occurredAt: deps.clock().toISOString(),
          },
          context.executionContext.durableExecutionArn,
        )
        .catch((error: unknown) => {
          if (!hasMovedOn(error)) throw error;
        });
    });
  };

export const handler = instrument(
  telemetry,
  onFirstInvocation(() =>
    withDurableExecution(
      makeHandler({
        payments: connectPaymentsFromEnvironment(),
        clock: () => new Date(),
        record: recordEffectContext,
      }),
    ),
  ),
  { route: 'expire-payment' },
);
