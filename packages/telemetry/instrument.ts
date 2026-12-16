import { classifyError } from '@payments/errors';
import type { Context } from 'aws-lambda';
import { type Outcome, recordContext, resetTelemetry } from './context.ts';
import { openCalls, trackOpenCalls } from './open-calls.ts';
import type { Telemetry } from './telemetry.ts';

// Any Lambda trigger: API Gateway, a queue, a schedule or a durable function.
export type LambdaHandler<Event, Result> = (
  event: Event,
  context: Context,
) => Promise<Result>;

export type InstrumentOptions<Result> = {
  // The entry point's name on the wide event and the metric dimension, such as `POST /orders` or `expire-orders`.
  readonly route: string;
  // Lambda kills a timed-out invocation before the wide event, so write it this long before the timeout.
  readonly deadlineMarginMs?: number;
  // A handler that answers a failure with a value, such as an HTTP error response, says which outcome the value carries.
  readonly outcomeOf?: (result: Result) => Outcome;
};

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error('Handler threw a non-Error value');

// Settling reports whether the deadline already wrote the wide event, so the caller writes at most one.
const scheduleDeadlineEvent = (
  telemetry: Telemetry,
  context: Context,
  marginMs: number | undefined,
): (() => boolean) => {
  if (marginMs === undefined) return () => false;

  let written = false;
  const timer = setTimeout(() => {
    written = true;
    recordContext(telemetry, { outcome: 'timeout' });
    telemetry.logger.appendKeys({ open_calls: openCalls() });
    telemetry.logger.error(
      'invocation',
      new Error('Invocation reached its deadline'),
    );
  }, context.getRemainingTimeInMillis() - marginMs);

  return () => {
    clearTimeout(timer);
    return written;
  };
};

export const instrument = <Event, Result>(
  telemetry: Telemetry,
  handler: LambdaHandler<Event, Result>,
  options: InstrumentOptions<Result>,
): LambdaHandler<Event, Result> => {
  if (options.deadlineMarginMs !== undefined) trackOpenCalls();
  const outcomeOf = options.outcomeOf ?? ((): Outcome => 'success');

  return async (event, context) => {
    const { logger, metrics, tracer } = telemetry;
    resetTelemetry(telemetry);
    const settleDeadline = scheduleDeadlineEvent(
      telemetry,
      context,
      options.deadlineMarginMs,
    );

    try {
      // Annotations land only inside the subsegment, so every record happens within it.
      const response = await tracer.trace('handler', async () => {
        tracer.annotateColdStart();
        recordContext(telemetry, {
          route: options.route,
          requestId: context.awsRequestId,
        });

        const result = await handler(event, context).catch((error: unknown) => {
          recordContext(telemetry, { outcome: classifyError(error).outcome });
          throw error;
        });
        recordContext(telemetry, { outcome: outcomeOf(result) });

        return result;
      });

      // The deadline event is this invocation's wide event, so a late return writes no second one.
      if (!settleDeadline()) logger.info('invocation');

      return response;
    } catch (error: unknown) {
      if (!settleDeadline()) logger.error('invocation', asError(error));

      throw error;
    } finally {
      metrics.flush();
    }
  };
};
