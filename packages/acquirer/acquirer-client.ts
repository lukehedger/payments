import { IntegrationError } from '@payments/errors';
import {
  type AuthorisationResponse,
  type AuthorisePaymentInput,
  authorisationResponseSchema,
  type CapturePaymentInput,
  type CaptureResponse,
  captureResponseSchema,
  type RefundPaymentInput,
  type RefundResponse,
  refundResponseSchema,
  type VoidAuthorisationInput,
} from '@payments/schema';
import { z } from 'zod';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type AcquirerClientDeps = {
  readonly baseUrl: string;
  readonly apiKey: () => Promise<string>;
  readonly fetch?: Fetch;
  readonly timeoutMs?: number;
};

// The acquirer reports each authorisation and refund result later, in a notification.
export type AcquirerClient = {
  readonly authorise: (
    input: AuthorisePaymentInput,
  ) => Promise<AuthorisationResponse>;
  readonly capture: (input: CapturePaymentInput) => Promise<CaptureResponse>;
  readonly voidAuthorisation: (input: VoidAuthorisationInput) => Promise<void>;
  readonly refund: (input: RefundPaymentInput) => Promise<RefundResponse>;
};

const INTEGRATION = 'acquirer';
const DEFAULT_TIMEOUT_MS = 10_000;

export const createAcquirerClient = (
  deps: AcquirerClientDeps,
): AcquirerClient => {
  const send = deps.fetch ?? fetch;

  // The idempotency key is the payment id or the refund id, so a retried call never moves money twice.
  const post = async <Answer extends z.ZodType>(
    path: string,
    idempotencyKey: string,
    body: Readonly<Record<string, string | number>>,
    answer: Answer,
  ): Promise<z.infer<Answer>> => {
    const response = await send(`${deps.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await deps.apiKey()}`,
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    }).catch((error: unknown) => {
      throw new IntegrationError(INTEGRATION, { cause: error });
    });
    if (!response.ok) {
      throw new IntegrationError(INTEGRATION, {
        cause: new Error(`${path} answered ${response.status}`),
      });
    }
    const parsed = answer.safeParse(
      await response.json().catch(() => undefined),
    );
    if (!parsed.success) {
      throw new IntegrationError(INTEGRATION, {
        cause: new Error(`${path} answered an unexpected body`),
      });
    }

    return parsed.data;
  };

  return {
    authorise: ({ paymentId, amount, currency, cardToken }) =>
      post(
        '/authorisations',
        paymentId,
        { merchantReference: paymentId, amount, currency, cardToken },
        authorisationResponseSchema,
      ),
    capture: ({ paymentId, amount, currency }) =>
      post(
        `/authorisations/${encodeURIComponent(paymentId)}/captures`,
        paymentId,
        { amount, currency },
        captureResponseSchema,
      ),
    voidAuthorisation: async ({ paymentId }) => {
      await post(
        `/authorisations/${encodeURIComponent(paymentId)}/voids`,
        paymentId,
        {},
        z.unknown(),
      );
    },
    refund: ({ paymentId, refundId, amount, currency }) =>
      post(
        `/payments/${encodeURIComponent(paymentId)}/refunds`,
        refundId,
        { refundReference: refundId, amount, currency },
        refundResponseSchema,
      ),
  };
};
