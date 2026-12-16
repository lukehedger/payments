# @payments/errors

One error class per kind of failure and the one place that classifies them. This package is a leaf: it imports no other workspace package.

## Public API

- `ValidationError(issues)` - an input failed its schema. Takes Zod issues as they are and keeps them on the error for telemetry. Never return them to a caller, because they tell the caller the expected input format.
- `AuthenticationError(message)` - the request did not prove its sender, such as an acquirer notification with a wrong signature.
- `NotFoundError(message)` - the requested entity does not exist.
- `ConflictError(message)` - another write changed the state after the gate read it, so nothing was persisted. The caller may retry.
- `DecisionRejectedError(code, message)` - the core rejected the command. The code is the invariant the command would break.
- `IntegrationError(integration, options)` - an external system failed.
- `classifyError(error)` - the public `code` and the telemetry `outcome` (`client_error`, `server_error`, `timeout` or `assertion_failed`) for any thrown value. Anything unrecognised is an `InternalError` server error. A failed core assertion is an `InternalError` with the `assertion_failed` outcome. A transport maps the code to its own response, such as an HTTP status.
- `isAssertionFailure(error)` - whether the value is an `AssertionError`. It matches the name, because this leaf cannot import the core.
- `ErrorClassification`, `ErrorOutcome`, `ValidationIssue` - the types of the values above.

A new kind of failure needs a class in `errors.ts` and one branch in `classifyError`.

## Example

```ts
import { classifyError, DecisionRejectedError } from '@payments/errors';

const result = await gate.apply({ streamId, command });
if (result.outcome === 'rejected') {
  const { invariant } = result.rejection;
  throw new DecisionRejectedError(
    invariant,
    `The command would break the ${invariant} rule`,
  );
}

// classifyError(error) is { code: 'closed-account-is-final', outcome: 'client_error' }.
```
