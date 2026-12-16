import { randomUUID } from 'node:crypto';
import type { Payments } from '@payments/gate';
import {
  commandAnswerSchema,
  requestRefundRequestSchema,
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

export type RequestRefundDeps = {
  readonly payments: Pick<Payments, 'execute'>;
  readonly clock: () => Date;
  readonly generateRefundId: () => string;
  readonly record: RecordPaymentContext;
};

export const makeHandler =
  (deps: RequestRefundDeps): ApiHandler =>
  async (event) => {
    const { idempotencyKey, command } = parseRequest(
      requestRefundRequestSchema,
      {
        ...event,
        occurredAt: deps.clock().toISOString(),
        refundId: deps.generateRefundId(),
      },
    );
    deps.record({ paymentId: command.paymentId });

    const { state, events } = await deps.payments.execute(
      command,
      idempotencyKey,
    );
    deps.record({ paymentStatus: state.status });
    // A repeated request answers with the refund the first request created, not the id generated for the repeat.
    const [requested] = events;

    return answer(
      202,
      commandAnswerSchema.parse({
        paymentId: command.paymentId,
        status: state.status,
        refundId:
          requested?.type === 'refund_requested'
            ? requested.refundId
            : undefined,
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
        generateRefundId: randomUUID,
        record: recordPaymentContext,
      }),
    ),
    { route: 'POST /payments/{paymentId}/refunds' },
  ),
);
