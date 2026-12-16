# @payments/schema

Zod schemas for every shape that enters or leaves the system. Each schema gives the compile-time type through `z.infer` and the runtime validation. A command schema parses straight into the core's command, so this package imports the core's types and no other workspace package.

## Public API

- `payment-requests.ts` - one schema for each API route. Each command schema parses the API Gateway event, the time and any generated id straight into the core's command, with an `Assert<Same<...>>` beside it.
- `acquirer.ts` - the acquirer notification, parsed into a command, and the answers of the acquirer API.
- `payment-events.ts` - the context and the events. `parsePaymentEvent` parses a stored event and fails an assertion on a corrupt one.
- `payment-view.ts`, `published-events.ts`, `durable-inputs.ts` and `stream-records.ts` - the read answer, the published contract, the input of each durable function and the keys of a streamed item.

- `Same<A, B>` - `true` when `A` and `B` accept the same values, otherwise `false`.
- `Assert<T>` - compiles only when `T` is `true`. `Assert<Same<z.infer<typeof schema>, Command>>` ties a command schema to the core's command type, so a command on one side only fails the type check.

## Example

```ts
import type { OrderCommand } from '@payments/core';
import { type Assert, type Same } from '@payments/schema';
import { z } from 'zod';

export const orderCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('place_order'),
    quantity: z.number().int().positive(),
  }),
  z.strictObject({ type: z.literal('cancel_order') }),
]);

export type OrderCommandMatchesCore = Assert<
  Same<z.infer<typeof orderCommandSchema>, OrderCommand>
>;

const result = orderCommandSchema.safeParse(input);
if (!result.success) throw new ValidationError(result.error.issues);
```
