# @payments/schema

Zod schemas for every shape that enters or leaves the system. Each schema gives the compile-time type through `z.infer` and the runtime validation. A command schema parses straight into the core's command, so this package imports the core's types and no other workspace package.

## Public API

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
