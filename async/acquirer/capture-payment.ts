import { withDurableExecution } from '@aws/durable-execution-sdk-js';
import type { AcquirerClient } from '@payments/acquirer';
import type { LaterPaymentCommand, Payments } from '@payments/gate';
import { capturePaymentInputSchema } from '@payments/schema';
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

export type CapturePaymentDeps = {
  readonly acquirer: Pick<AcquirerClient, 'capture'>;
  readonly payments: Pick<Payments, 'execute'>;
  readonly clock: () => Date;
  readonly record: RecordEffectContext;
};

export const makeHandler =
  (deps: CapturePaymentDeps): DurableHandler =>
  async (event, context) => {
    const input = parseInput(capturePaymentInputSchema, event);
    deps.record({ paymentId: input.paymentId });

    const response = await context.step('request-capture', () =>
      deps.acquirer.capture(input),
    );
    deps.record({ acquirerOutcome: response.status });

    await context.step('record-capture', async () => {
      const facts = {
        paymentId: input.paymentId,
        occurredAt: deps.clock().toISOString(),
      };
      const command: LaterPaymentCommand =
        response.status === 'captured'
          ? { ...facts, type: 'confirm_capture', amount: response.amount }
          : {
              ...facts,
              type: 'fail_capture',
              captureFailureReason: response.reason,
            };
      await deps.payments.execute(
        command,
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
  { route: 'capture-payment' },
);
