import { classifyError, ValidationError } from '@payments/errors';
import type { LambdaHandler } from '@payments/telemetry';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import type { z } from 'zod';

export type ApiHandler = LambdaHandler<
  APIGatewayProxyEvent,
  APIGatewayProxyResult
>;

export type TransportOptions = {
  // The acquirer retries until it gets a 2xx, and a rejected notification never succeeds on a retry.
  readonly acknowledgeRejections?: boolean;
};

export const parseRequest = <Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.infer<Schema> => {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues);

  return parsed.data;
};

export const answer = (
  statusCode: number,
  body: unknown,
): APIGatewayProxyResult => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

// Every other client error code is a rejection that names the invariant the command would break.
const CLIENT_STATUS: Readonly<Record<string, number>> = {
  ValidationError: 400,
  Unauthenticated: 401,
  NotFound: 404,
  Conflict: 409,
};
const REJECTED_STATUS = 422;

const statusOf = (error: unknown, options: TransportOptions): number => {
  const { code, outcome } = classifyError(error);
  switch (outcome) {
    case 'client_error': {
      const status = CLIENT_STATUS[code];
      if (status !== undefined) return status;
      return options.acknowledgeRejections ? 200 : REJECTED_STATUS;
    }
    case 'timeout':
      return 504;
    case 'server_error':
      return code === 'IntegrationFailure' ? 502 : 500;
    case 'assertion_failed':
      return 500;
    default: {
      const unhandled: never = outcome;
      throw new Error(`Unhandled error outcome ${typeof unhandled}`);
    }
  }
};

// A client error message is written for the caller. A server error message may hold internals, so it stays in the wide event.
const bodyOf = (error: unknown): { code: string; message: string } => {
  const { code, outcome } = classifyError(error);
  if (outcome === 'client_error' && error instanceof Error) {
    return { code, message: error.message };
  }

  return { code, message: 'The request failed. Retry it later.' };
};

// Wraps the instrumented handler, so the wide event records the error before the transport answers it.
export const answerErrors =
  (handler: ApiHandler, options: TransportOptions = {}): ApiHandler =>
  (event, context) =>
    handler(event, context).catch((error: unknown) =>
      answer(statusOf(error, options), bodyOf(error)),
    );
