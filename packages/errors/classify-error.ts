import {
  AuthenticationError,
  ConflictError,
  DecisionRejectedError,
  IntegrationError,
  NotFoundError,
  ValidationError,
} from './errors.ts';

export type ErrorOutcome =
  | 'client_error'
  | 'server_error'
  | 'timeout'
  | 'assertion_failed';

// The code is safe to show a caller. A transport, such as an HTTP handler, maps it to its own response.
export type ErrorClassification = {
  readonly code: string;
  readonly outcome: ErrorOutcome;
};

// The single source of truth for the error taxonomy, so every entry point records the same outcome for the same failure.
export const classifyError = (error: unknown): ErrorClassification => {
  if (error instanceof ValidationError) return clientError('ValidationError');
  if (error instanceof AuthenticationError)
    return clientError('Unauthenticated');
  if (error instanceof NotFoundError) return clientError('NotFound');
  if (error instanceof ConflictError) return clientError('Conflict');
  if (error instanceof DecisionRejectedError) return clientError(error.code);
  if (error instanceof IntegrationError) {
    return { code: 'IntegrationFailure', outcome: faultOf(error) };
  }

  return { code: 'InternalError', outcome: faultOf(error) };
};

const clientError = (code: string): ErrorClassification => ({
  code,
  outcome: 'client_error',
});

// Matched by name because this leaf cannot import the core. Node's assert module throws the same name, which is also a broken assumption.
export const isAssertionFailure = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AssertionError';

const faultOf = (error: unknown): ErrorOutcome => {
  if (isAssertionFailure(error)) return 'assertion_failed';
  if (isTimeout(error)) return 'timeout';
  return 'server_error';
};

const TIMEOUT_PATTERN =
  /\b(timeout|timed out|etimedout|econnaborted|socket hang up|abort(ed)?)\b/i;

const isTimeout = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  if (TIMEOUT_PATTERN.test(error.message)) return true;

  return isTimeout(error.cause);
};
