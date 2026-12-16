# Gate

The only path for a state change. The gate loads the current state from the store, passes the state and the command to the core's pure decision function and persists an approved decision with a conditional write. It returns a rejection unchanged and does no I/O between the read and the write.

The gate is generic over the core's State, Command, Event and Rejection types. It takes the core's functions as arguments, so the core needs no knowledge of the gate. The core returns a value of the shape below and declares that shape itself, because it imports no other package.

Each call returns one of these outcomes. Nothing is thrown except store failures.

- `approved` - the decision is persisted. Carries the new state.
- `rejected` - the core refused the command. Carries the core's rejection as it was returned.
- `conflict` - another write landed between the read and the write, so nothing was persisted. The caller may retry, which decides again on fresh state.

- `replayed` - the stream already holds the idempotency key, so nothing was appended. Carries the current state and the events the first command with the key appended.

Bind the gate once per entity, such as in `order.ts`. The binding is what the shell's handlers call. It exposes two methods:

- `execute` runs a command through `apply`. It raises `rejected` as a `DecisionRejectedError` and `conflict` as a `ConflictError`, so `classifyError` in the errors package classifies every outcome.
- `read` returns the entity's state through `load`, which is the same load the decider receives. It raises a `NotFoundError` when the entity does not exist. It never calls `decide`.

The binding is also where the shell adds a fact to the command, before the gate reads the state. A fact comes from an external system or from the `read` of another entity's binding, passed in through the deps. ARCHITECTURE.md says how an invariant that spans entities holds.

## Public API

- `createEventSourcedGate({ eventLog, initialState, decide, evolve })` - returns `apply({ streamId, command, idempotencyKey })`, `load(streamId)` and `loadEvent(streamId, sequence)`. State is the replay of every event through `evolve` from `initialState`. `load` returns `undefined` for an empty stream. `loadEvent` returns the event at a sequence and the state once it applied.
- `createPayments({ store, clock, generatePaymentId, generateTransferReference })` - the binding for payments in `payment.ts`. `initiate` claims the idempotency record, builds the context and opens the stream. `execute` runs a later command. `recordNotification` resolves a bank transfer by its reference, then runs the command with the notification id as its idempotency key. `read`, `listForOrder` and `readEffects` serve the reads. `readEffects` returns the durable functions and the published event that follow a persisted event (`payment-effects.ts`).
- `connectPayments({ tableName, parseEvent })` - the binding a deployed handler uses, on the DynamoDB store.
- `Decision<Event, Rejection>` - what `decide` returns: `{ outcome: 'approved', events }` or `{ outcome: 'rejected', rejection }`.
- `EventSourcedCommand`, `EventSourcedResult`, `EventSourcedGate`, `EventSourcedGateDeps` - the types around them.

`apply` projects the new state before it appends the events. An event that fails a core assertion in `evolve` throws there, so the stream never holds it.

## Example

```ts
import { decide, evolve, initialState } from '@payments/core';
import { ConflictError, DecisionRejectedError } from '@payments/errors';
import { createEventSourcedGate } from '@payments/gate';

const gate = createEventSourcedGate({ eventLog, initialState, decide, evolve });

const result = await gate.apply({
  streamId: 'order-1',
  command: { type: 'place_order' },
  idempotencyKey: request.idempotencyKey,
});
if (result.outcome === 'rejected') {
  const { invariant } = result.rejection;
  throw new DecisionRejectedError(
    invariant,
    `The command would break the ${invariant} rule`,
  );
}
if (result.outcome === 'conflict') {
  throw new ConflictError(
    'Order order-1 changed during the request. Retry it.',
  );
}
```
