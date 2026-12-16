import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { AuthenticationError } from '@payments/errors';
import { verifyNotificationSignature } from '../index.ts';

const body = '{"id":"notification-1"}';
const signed = createHmac('sha256', 'secret').update(body).digest('hex');

describe('notification signature', () => {
  test('accepts a body signed with the shared secret', () => {
    expect(() =>
      verifyNotificationSignature('secret', { body, signature: signed }),
    ).not.toThrow();
  });

  test.each([
    ['no signature', { body, signature: undefined }],
    ['another body', { body: '{"id":"notification-2"}', signature: signed }],
    ['a truncated signature', { body, signature: signed.slice(2) }],
    ['no body', { body: null, signature: signed }],
  ])('refuses %s', (_case, notification) => {
    expect(() => verifyNotificationSignature('secret', notification)).toThrow(
      AuthenticationError,
    );
  });
});
