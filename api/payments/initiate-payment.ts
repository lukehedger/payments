import type { Payments } from '@payments/gate';
import {
  commandAnswerSchema,
  initiatePaymentRequestSchema,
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

export type InitiatePaymentDeps = {
  readonly payments: Pick<Payments, 'initiate'>;
  readonly record: RecordPaymentContext;
};

export const makeHandler =
  (deps: InitiatePaymentDeps): ApiHandler =>
  async (event) => {
    const { idempotencyKey, request } = parseRequest(
      initiatePaymentRequestSchema,
      event,
    );
    deps.record({ orderId: request.orderId, method: request.method });

    const { state } = await deps.payments.initiate(request, idempotencyKey);
    const { context } = state;
    deps.record({ paymentId: context.paymentId, paymentStatus: state.status });

    return answer(
      202,
      commandAnswerSchema.parse({
        paymentId: context.paymentId,
        status: state.status,
        transferReference:
          context.method === 'bank_transfer'
            ? context.transferReference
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
        record: recordPaymentContext,
      }),
    ),
    { route: 'POST /payments' },
  ),
);
