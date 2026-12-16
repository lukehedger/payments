import {
  createSecretReader,
  verifyNotificationSignature,
} from '@payments/acquirer';
import type { Payments } from '@payments/gate';
import { acquirerNotificationSchema } from '@payments/schema';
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
  requireEnvironment,
} from '../runtime.ts';
import {
  type RecordPaymentContext,
  recordPaymentContext,
  telemetry,
} from '../telemetry.ts';

export type ReceiveNotificationDeps = {
  readonly payments: Pick<Payments, 'recordNotification'>;
  readonly signingSecret: () => Promise<string>;
  readonly record: RecordPaymentContext;
};

const SIGNATURE_HEADER = 'acquirer-signature';

const signatureOf = (
  headers: Readonly<Record<string, string | undefined>> | null,
): string | undefined =>
  Object.entries(headers ?? {}).find(
    ([name]) => name.toLowerCase() === SIGNATURE_HEADER,
  )?.[1];

// An API Gateway authoriser never sees the body, so the handler verifies the signature before it parses anything.
export const makeHandler =
  (deps: ReceiveNotificationDeps): ApiHandler =>
  async (event) => {
    verifyNotificationSignature(await deps.signingSecret(), {
      body: event.body,
      signature: signatureOf(event.headers),
    });
    const notification = parseRequest(acquirerNotificationSchema, event);
    deps.record({
      notificationId: notification.notificationId,
      notificationType: notification.command.type,
    });

    const { state } = await deps.payments.recordNotification(notification);
    deps.record({
      paymentId: state.context.paymentId,
      paymentStatus: state.status,
    });

    return answer(200, { received: true });
  };

export const handler = answerErrors(
  instrument(
    telemetry,
    onFirstInvocation(() =>
      makeHandler({
        payments: connectPaymentsFromEnvironment(),
        signingSecret: createSecretReader({
          secretId: requireEnvironment('NOTIFICATION_SECRET_ID'),
          clock: () => new Date(),
        }),
        record: recordPaymentContext,
      }),
    ),
    { route: 'POST /acquirer/notifications' },
  ),
  { acknowledgeRejections: true },
);
