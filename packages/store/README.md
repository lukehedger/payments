# Store

The persistence contract for domain state. The store knows nothing of the core. It stores the values it is given. Only the gate calls it.

This package holds the interface for the persistence mode, an in-memory implementation and the contract suite. The in-memory implementation backs the gate tests. A durable implementation, such as a DynamoDB single-table store, goes beside it and runs the same contract suite. It parses each value it reads with a parse function that the caller passes in, so the core never sees unchecked data.

Every write is conditional. A write that loses a race returns `{ outcome: 'conflict' }` instead of overwriting. Any other failure is thrown.

## Contract

Every implementation passes the same contract suite in `tests/contract/`. The in-memory implementation runs it in the unit tests. The suite includes two concurrent conditional writes at the same version: exactly one wins and the other returns a conflict. A change that lets both succeed fails the suite.

## Public API

- `EventLog<Event>` - `read(streamId)` returns the stream and its version. `append(streamId, { expectedVersion, idempotencyKey, events })` appends only when the stream is still at `expectedVersion`.
- `createInMemoryEventLog(deps)` - the contract in memory.
- `PaymentStore<Event>` - an `EventLog` keyed by payment id, plus `findPaymentsOfOrder`, `findPaymentOfTransfer` and `claimIdempotencyKey`. The append that opens a stream writes the index entries that `indexOf` returns for its first event in the same conditional write. A second payment with the same transfer reference is a conflict.
- `createInMemoryPaymentStore({ clock, indexOf })` and `createDynamoPaymentStore({ clock, indexOf, tableName, parseEvent, client? })` - the two implementations. Both run the contract suite in `tests/contract/payment-store.ts`. The DynamoDB suite runs only when `DYNAMODB_ENDPOINT` and `PAYMENTS_TABLE_NAME` name a table, such as one in DynamoDB Local.
- `EventStream`, `StoredEvent`, `Append`, `AppendResult` - the types around them.

## Example

```ts
import { createInMemoryEventLog } from '@payments/store';

const eventLog = createInMemoryEventLog<OrderEvent>({
  clock: () => new Date(),
});

const { version } = await eventLog.read('order-1');
const result = await eventLog.append('order-1', {
  expectedVersion: version,
  idempotencyKey: 'request-1',
  events: [{ type: 'order_placed' }],
});
```
