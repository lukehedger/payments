import { createHmac, timingSafeEqual } from 'node:crypto';
import { AuthenticationError } from '@payments/errors';

export type SignedNotification = {
  readonly body: string | null | undefined;
  readonly signature: string | undefined;
};

// The acquirer signs the raw body with HMAC-SHA256 and sends the hex digest.
export const verifyNotificationSignature = (
  secret: string,
  { body, signature }: SignedNotification,
): void => {
  if (signature === undefined || body === null || body === undefined) {
    throw new AuthenticationError('Notification is not signed');
  }
  const expected = createHmac('sha256', secret).update(body).digest();
  const received = Buffer.from(signature, 'hex');
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    throw new AuthenticationError('Notification signature does not match');
  }
};
