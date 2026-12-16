import type { Payments } from '@payments/gate';
import { readPaymentRequestSchema, toPaymentView } from '@payments/schema';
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

export type ReadPaymentDeps = {
  readonly payments: Pick<Payments, 'read'>;
  readonly record: RecordPaymentContext;
};

export const makeHandler =
  (deps: ReadPaymentDeps): ApiHandler =>
  async (event) => {
    const paymentId = parseRequest(readPaymentRequestSchema, event);
    deps.record({ paymentId });

    const state = await deps.payments.read(paymentId);
    deps.record({ paymentStatus: state.status });

    return answer(200, toPaymentView(state));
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
    { route: 'GET /payments/{paymentId}' },
  ),
);
