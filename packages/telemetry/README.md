# @payments/telemetry

Logging, tracing and metrics for Lambda handlers through Powertools. Each invocation emits one wide structured event that carries all the context gathered during the request. Handlers record context. They do not log each step.

## Public API

- `createTelemetry({ serviceName, namespace })` - a `Telemetry` (logger, tracer and metrics) backed by Powertools. Metrics publish to the CloudWatch `namespace` in Embedded Metric Format.
- `instrument(telemetry, handler, { route, deadlineMarginMs?, outcomeOf? })` - wraps a Lambda handler for any trigger, such as API Gateway, a queue, a schedule or a durable function. It resets the context a warm container kept, traces the invocation in a `handler` subsegment, records `route`, `request_id` and `outcome`, then writes the wide event as `invocation` and flushes metrics. A thrown error takes its outcome from `classifyError` in the errors package. A returned value is a `success` unless `outcomeOf` says otherwise, such as for an HTTP error response. With `deadlineMarginMs` it writes the wide event that long before the Lambda timeout, with `outcome: timeout` and the outbound calls still open in `open_calls`.
- `recordContext(telemetry, context)` - records the request keys.
- `createContextRecorder<AppContext>(routing)` - returns a recorder for the request keys plus the app's own keys. `routing` declares a kind for every app key, so a key without one fails to compile.
- `resetTelemetry(telemetry)` - clears logger keys and metric dimensions, for a shell that does not use `instrument`.
- Types: `Telemetry`, `TelemetryLogger`, `TelemetryTracer`, `TelemetryMetrics`, `TelemetryConfig`, `MetricUnit`, `RequestContext`, `Outcome`, `ContextKind`, `ContextRouting`, `ContextShape`, `ContextValue`, `RecordContext`, `LambdaHandler` and `InstrumentOptions`.

Every recorded key reaches the wide event in snake case. Its kind decides where else it goes:

| Kind         | Wide event | X-Ray      | Metric dimension |
| ------------ | ---------- | ---------- | ---------------- |
| `dimension`  | yes        | annotation | yes              |
| `annotation` | yes        | annotation | no               |
| `metadata`   | yes        | metadata   | no               |
| `log`        | yes        | no         | no               |

Give `dimension` only to low-cardinality keys, since each value is a new metric series. `route` and `outcome` are dimensions, `status_code` and `client_id` are annotations and `request_id` is log only.

`outcome` is `success`, `client_error`, `server_error`, `timeout` or `assertion_failed`. Alarm on a single `assertion_failed` wide event, so a broken invariant never hides among generic errors. `.claude/rules/cdk.md` says how.

This package depends only on `@payments/errors`, which classifies the failures it records.

A metric added without dimensions carries one dimension set for each recorded context that had a dimension, so its series cannot be summed. Pass explicit dimensions to `addMetric` to emit it once with only those.

X-Ray writes land only inside an open `tracer.trace()` subsegment. Elsewhere they are skipped, while the wide event key and metric dimension still land.

## Example

```ts
import {
  createContextRecorder,
  createTelemetry,
  instrument,
} from '@payments/telemetry';

type OrderContext = {
  readonly orderId: string;
  readonly channel: 'web' | 'store';
};

const recordOrderContext = createContextRecorder<OrderContext>({
  orderId: 'annotation',
  channel: 'dimension',
});

const telemetry = createTelemetry({
  serviceName: 'orders-create',
  namespace: 'Orders',
});

export const handler = instrument(
  telemetry,
  async (event: { readonly orderId: string }) => {
    recordOrderContext(telemetry, { orderId: event.orderId, channel: 'web' });
    telemetry.metrics.addMetric('OrderCreated', 'Count', 1, { channel: 'web' });

    return await gate.execute({ streamId: event.orderId, command });
  },
  { route: 'create-order' },
);
```
