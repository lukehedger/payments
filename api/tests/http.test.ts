import { describe, expect, test } from 'bun:test';
import {
  AuthenticationError,
  ConflictError,
  DecisionRejectedError,
  IntegrationError,
  NotFoundError,
  ValidationError,
} from '@payments/errors';
import { answerErrors } from '../http.ts';
import { apiEvent, lambdaContext } from './requests.ts';

const failingWith = (error: Error) => async () => {
  throw error;
};

const assertionFailure = (): Error => {
  const error = new Error('Invariant broken');
  error.name = 'AssertionError';
  return error;
};

describe('HTTP transport', () => {
  test.each([
    [new ValidationError([]), 400],
    [new AuthenticationError('Notification is not signed'), 401],
    [new NotFoundError('Payment payment-1 does not exist'), 404],
    [new ConflictError('Payment payment-1 changed'), 409],
    [
      new DecisionRejectedError('captured-within-authorised', 'Capture failed'),
      422,
    ],
    [new IntegrationError('acquirer'), 502],
    [assertionFailure(), 500],
  ])('answers %p with %p', async (error, statusCode) => {
    const result = await answerErrors(failingWith(error))(
      apiEvent({}),
      lambdaContext,
    );

    expect(result.statusCode).toBe(statusCode);
  });

  test('acknowledges a rejection when asked, so the acquirer stops retrying', async () => {
    const result = await answerErrors(
      failingWith(
        new DecisionRejectedError(
          'funds-match-amount',
          'Funds received failed',
        ),
      ),
      { acknowledgeRejections: true },
    )(apiEvent({}), lambdaContext);

    expect(result.statusCode).toBe(200);
  });

  test('keeps the message of a server error from the caller', async () => {
    const result = await answerErrors(
      failingWith(new Error('Table payments-table is missing')),
    )(apiEvent({}), lambdaContext);

    expect(result.body).not.toContain('payments-table');
  });
});
