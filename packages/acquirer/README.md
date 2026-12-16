# @payments/acquirer

The adapter for the acquirer. The durable functions call it after a decision, and the notification handler uses it to check who sent a notification. It imports only the schema and the errors packages, so it knows nothing of the core.

## Public API

- `createAcquirerClient({ baseUrl, apiKey, fetch?, timeoutMs? })` - `authorise`, `capture`, `voidAuthorisation` and `refund`. Each call passes the payment id or the refund id as the idempotency key, so a retry never moves money twice. It parses each answer with a schema from `@payments/schema`. A failed call, an error status or an unexpected body raises an `IntegrationError`.
- `verifyNotificationSignature(secret, { body, signature })` - checks the HMAC-SHA256 signature of the raw body. It raises an `AuthenticationError` when the signature is missing or wrong.
- `createSecretReader({ secretId, clock, client?, cacheMs? })` - reads a secret from Secrets Manager and keeps it for `cacheMs` (5 minutes by default).

The acquirer reports the result of an authorisation and of a refund later, in a notification. A capture answers with its result at once.

The request and answer shapes stand in for the API of the acquirer until its contract is confirmed.
