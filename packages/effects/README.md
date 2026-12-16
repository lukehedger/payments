# @payments/effects

The adapters the stream consumer uses to run the effects of each persisted event. It is generic: it takes names and plain values, and imports only the errors package.

## Public API

- `createDurableStarter({ client? })` - starts a durable function with an asynchronous invoke. The execution name makes a repeated start return the running execution, so a redelivered stream record runs nothing twice.
- `createEventPublisher({ busName, source, client? })` - puts one event on the EventBridge bus. An entry that fails raises an `IntegrationError`, because `PutEvents` answers success even then.
