import type { Payments } from '@payments/gate';
import {
  commandAnswerSchema,
  requestCaptureRequestSchema,
} from '@payments/schema';
import { instrument } from '@payments/telemetry';
import {
  type ApiHandler,
  answer,
  answerErrors,
  parseRequest,
} from '../http.ts';
import {
  connectPaymentsFromEnvironment,
  onFirstInvocation,
} from '../runtime.ts';
import {
  type RecordPaymentContext,
  recordPaymentContext,
  telemetry,
} from '../telemetry.ts';

export type RequestCaptureDeps = {
  readonly payments: Pick<Payments, 'execute'>;
  readonly clock: () => Date;
  readonly record: RecordPaymentContext;
};

export const makeHandler =
  (deps: RequestCaptureDeps): ApiHandler =>
  async (event) => {
    const { idempotencyKey, command } = parseRequest(
      requestCaptureRequestSchema,
      { ...event, occurredAt: deps.clock().toISOString() },
    );
    deps.record({ paymentId: command.paymentId });

    const { state } = await deps.payments.execute(command, idempotencyKey);
    deps.record({ paymentStatus: state.status });

    return answer(
      202,
      commandAnswerSchema.parse({
        paymentId: command.paymentId,
        status: state.status,
      }),
    );
  };

export const handler = answerErrors(
  instrument(
    telemetry,
    onFirstInvocation(() =>
      makeHandler({
        payments: connectPaymentsFromEnvironment(),
        clock: () => new Date(),
        record: recordPaymentContext,
      }),
    ),
    { route: 'POST /payments/{paymentId}/capture' },
  ),
);
