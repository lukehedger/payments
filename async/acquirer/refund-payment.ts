import { withDurableExecution } from '@aws/durable-execution-sdk-js';
import type { AcquirerClient } from '@payments/acquirer';
import type { Payments } from '@payments/gate';
import { refundPaymentInputSchema } from '@payments/schema';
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

export type RefundPaymentDeps = {
  readonly acquirer: Pick<AcquirerClient, 'refund'>;
  readonly payments: Pick<Payments, 'execute'>;
  readonly clock: () => Date;
  readonly record: RecordEffectContext;
};

export const makeHandler =
  (deps: RefundPaymentDeps): DurableHandler =>
  async (event, context) => {
    const input = parseInput(refundPaymentInputSchema, event);
    deps.record({ paymentId: input.paymentId, refundId: input.refundId });

    const response = await context.step('request-refund', () =>
      deps.acquirer.refund(input),
    );
    deps.record({ acquirerOutcome: response.status });
    // The acquirer reports the refund result in a notification.
    if (response.status === 'pending') return;

    await context.step('record-refund-failure', async () => {
      await deps.payments.execute(
        {
          type: 'fail_refund',
          paymentId: input.paymentId,
          occurredAt: deps.clock().toISOString(),
          refundId: input.refundId,
          failureReason: response.reason,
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
  { route: 'refund-payment' },
);
