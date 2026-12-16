import { describe, expect, test } from 'bun:test';
import {
  AuthenticationError,
  classifyError,
  ConflictError,
  DecisionRejectedError,
  IntegrationError,
  NotFoundError,
  ValidationError,
} from '../index.ts';

const assertionFailure = (): Error => {
  const error = new Error('Balance is negative after the command');
  error.name = 'AssertionError';
  return error;
};

describe('classifyError', () => {
  test.each([
    [
      new ValidationError([{ path: ['quantity'], message: 'Too small' }]),
      'ValidationError',
    ],
    [new AuthenticationError('Signature does not match'), 'Unauthenticated'],
    [new NotFoundError('Order ord-1 not found'), 'NotFound'],
    [new ConflictError('Account acc-1 changed during the request'), 'Conflict'],
  ])('classifies %p as a client error', (error, code) => {
    expect(classifyError(error)).toEqual({ code, outcome: 'client_error' });
  });

  test('classifies a rejected decision as a client error with the rejection code', () => {
    const error = new DecisionRejectedError(
      'refund_within_captured',
      'Refund exceeds the captured amount',
    );

    expect(classifyError(error)).toEqual({
      code: 'refund_within_captured',
      outcome: 'client_error',
    });
  });

  test('classifies an integration failure as a server error', () => {
    const error = new IntegrationError('acme', {
      cause: new Error('ECONNRESET'),
    });

    expect(classifyError(error)).toEqual({
      code: 'IntegrationFailure',
      outcome: 'server_error',
    });
  });

  test('classifies an unknown error as a server error', () => {
    expect(
      classifyError(new Error('ConditionalCheckFailed on orders-table')),
    ).toEqual({ code: 'InternalError', outcome: 'server_error' });
  });

  test('classifies a failed core assertion as assertion_failed', () => {
    expect(classifyError(assertionFailure())).toEqual({
      code: 'InternalError',
      outcome: 'assertion_failed',
    });
  });

  test.each(['a string', undefined, { message: 'not an error' }])(
    'classifies the thrown value %p as a server error',
    (thrown) => {
      expect(classifyError(thrown).outcome).toBe('server_error');
    },
  );

  test('records a timeout anywhere in the cause chain', () => {
    const timeout = new DOMException('The operation timed out', 'TimeoutError');
    const error = new IntegrationError('acme', {
      cause: new Error('Token request failed', { cause: timeout }),
    });

    expect(classifyError(error)).toEqual({
      code: 'IntegrationFailure',
      outcome: 'timeout',
    });
  });

  test.each([
    new DOMException('The operation was aborted', 'AbortError'),
    new Error('socket hang up'),
  ])('records %p as a timeout', (error) => {
    expect(classifyError(error).outcome).toBe('timeout');
  });
});
