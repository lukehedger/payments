import type { Payments } from '@payments/gate';
import {
  listOrderPaymentsRequestSchema,
  toPaymentView,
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

export type ListOrderPaymentsDeps = {
  readonly payments: Pick<Payments, 'listForOrder'>;
  readonly record: RecordPaymentContext;
};

export const makeHandler =
  (deps: ListOrderPaymentsDeps): ApiHandler =>
  async (event) => {
    const orderId = parseRequest(listOrderPaymentsRequestSchema, event);
    deps.record({ orderId });

    const payments = await deps.payments.listForOrder(orderId);

    return answer(200, { payments: payments.map(toPaymentView) });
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
    { route: 'GET /payments' },
  ),
);
