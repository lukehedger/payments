---
paths:
  - "**/*.ts"
---

# TypeScript

`tsconfig.json` and `.oxlintrc.json` already enforce strict mode, unchecked index access, `unknown` over `any`, `type` over `interface`, `import type`, `const` over `var`, named exports, kebab-case file names, descriptive type parameter names and bans on `!` and `@ts-ignore`. Fix what they report. Never disable a rule inline or in config to get a change through.

The rules below need judgement. `code-quality.md` holds the rules that hold for any language, including naming, comments and tests.

## Negative space

State what must never happen, so a broken state fails to compile or fails loudly. Push each guarantee into the types where you can. Assert what the types cannot rule out.

**[SHOULD]** Make illegal states unrepresentable. Use a discriminated union, not optional fields that allow contradictory combinations.

```ts
type Order =
  | { readonly status: 'pending'; readonly lines: readonly Line[] }
  | { readonly status: 'shipped'; readonly lines: readonly Line[]; readonly shipment: Shipment };
```

**[MUST]** Make every branch over a union exhaustive, so a new member fails to compile. Key a registry by the union with a `Record`. End a `switch` with a default case that proves nothing is left. This is the one default case allowed. In the core and the gate, call `unreachable` from the core. Elsewhere, write `const unhandled: never = value` before you throw.

```ts
switch (order.status) {
  case 'pending': return ship(order);
  case 'shipped': return order;
  default: return unreachable(order, 'Unhandled order status');
}
```

**[SHOULD]** Brand identifiers and checked values, so one kind of value cannot pass for another and an unchecked value cannot pass for a checked one. Give each brand one constructor: a Zod schema with `.brand()` or a parse function. Never cast to a brand with `as` anywhere else.

```ts
const orderIdSchema = z.string().uuid().brand<'OrderId'>();
type OrderId = z.infer<typeof orderIdSchema>;

type PositiveAmount = number & { readonly __brand: 'PositiveAmount' };
const parseAmount = (value: number): PositiveAmount | undefined =>
  value > 0 ? (value as PositiveAmount) : undefined;
```

**[MUST]** Parse a branded value again when you read it back from JSON or DynamoDB. Serialisation drops the brand. Arithmetic drops it too: `a - b` on two `PositiveAmount`s is a plain `number`, because the result may not be positive. Check it again.

**[SHOULD]** Return a rejection as a value, so the caller must handle it. A decision is approved or rejected. A rejection names the `InvariantName` it protects. The gate turns a rejection into a `DecisionRejectedError`.

```ts
type Decision =
  | { readonly outcome: 'approved'; readonly events: readonly [Event, ...Event[]] }
  | { readonly outcome: 'rejected'; readonly rejection: { readonly invariant: InvariantName } };
```

**[MUST]** Choose how to handle a bad case by asking who can cause it.

| Case                                                                                        | Mechanism                                                  | Outcome                                    |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------ |
| An input that fails its schema                                                              | A Zod parse in the shell, which throws a `ValidationError` | `client_error`, such as a 400 over HTTP    |
| A valid command that breaks an invariant                                                    | A rejection that names the invariant                       | `client_error`, such as a 422 over HTTP    |
| A state the code rules out, such as a corrupt stream, a broken decider or an unparsed value | `assert` or `unreachable`                                  | `assertion_failed` and the assertion alarm |

A caller can cause the first two cases, so each one gets an answer. Only a bug can cause the third, so it pages someone. Never assert on a case that a valid command can reach. A withdrawal larger than the balance is a rejection, because a caller can send it. Never reject a case that only a bug can reach, because the rejection hides the bug as a client error. A non-positive amount in the core is an assertion, because the shell's schema has already refused it.

**[SHOULD]** Use a non-empty tuple, such as `readonly [Line, ...Line[]]`, where an empty list is illegal.

**[SHOULD]** Check a registry or config literal with `satisfies`. It checks the shape without widening the literal types.

**[MUST]** Assert what the types cannot rule out. Assert a core function's preconditions where it starts. Assert a state's postconditions in the function that builds the state, so that every path to the state checks them. `ARCHITECTURE.md` defines what happens when an assertion fails.

```ts
const openWith = (balance: number): Account => {
  assert(balance >= 0, 'Balance is negative');
  return { status: 'open', balance };
};
```

## Types

**[MUST]** Give every exported function explicit parameter and return types. Let inference type local values.

**[SHOULD]** Mark properties `readonly` and array parameters `readonly Line[]`.

**[MUST]** Use `undefined` for a missing value, never `null`.

**[MUST]** Derive a type from its schema (`z.infer`) or from a central type with `Pick`, `Omit` or `Partial`. Never duplicate a shape by hand.

**[MUST]** Parse external data with a Zod schema. Never use `as` to claim a shape you have not checked.

**[MUST]** Parse, don't validate. A check returns the narrower type it proves, such as a brand or a member of a union. A check that returns a boolean leaves the value with its unchecked type, so the next reader must check it again or trust it blindly.

```ts
// Validates: the caller still holds a plain string.
const isOrderId = (value: string): boolean => uuidPattern.test(value);

// Parses: the caller holds an OrderId or handles the failure.
const parseOrderId = (value: string): OrderId => orderIdSchema.parse(value);
```

**[MUST]** Give a generic a type parameter only when the signature uses it.

**[SHOULD]** Type ignored callback returns as `void`. Do not mark a callback parameter optional when it is always passed.

**[SHOULD]** Prefer a union or optional parameters over overloads. Where overloads are needed, put the most specific first.

## Functions over classes

**[SHOULD]** Model behaviour as plain functions over plain data. Where behaviour must vary, return an object of functions from a factory.

Use `class` only for errors (`instanceof` needs the prototype chain), CDK constructs and stacks or a mirror of the shape of a vendor SDK.

**[SHOULD]** Inject dependencies as a `deps` argument typed with the narrowest shape you use. Inject the clock too, so time-dependent logic is testable.

```ts
type Deps = { readonly store: OrderStore; readonly clock: () => Date };

const expireOrder = async (deps: Deps, id: OrderId): Promise<void> => {
  const order = await deps.store.read(id);
  if (order && order.expiresAt < deps.clock()) await deps.store.append(id, { type: 'order_expired' });
};
```

## Immutability

**[SHOULD]** Treat a `let` as a signal to restructure. Use an expression, a `reduce` or an extracted function that returns the value. Build new values. Never mutate inputs. Mutated module-level state leaks between invocations in a warm Lambda.

**[MUST]** Default with `??`. `||` replaces every falsy value, so a real `0`, `''` or `false` becomes the fallback with no error. Before you change an existing `||`, check that no falsy value relies on it.

## Async

**[SHOULD]** Recover with `.catch()` on the one call that can fail, not a `try` block wrapped around it. Keep `try`/`catch` for `finally` cleanup, synchronous throws or one recovery shared by several calls.

**[MUST]** Type a caught value as `unknown` and narrow it before use. Re-throw what you cannot handle.

```ts
const contract = await readContract(id).catch((error: unknown) => {
  if (error instanceof ContractNotFoundError) return undefined;
  throw error;
});
```

**[SHOULD]** Use `Promise.allSettled` for independent concurrent work and decide what a partial failure means. `Promise.all` discards completed results on the first rejection. Use it only for all-or-nothing work.

## Naming

**[MUST]** Use PascalCase for types and classes, camelCase for functions and variables and UPPER_SNAKE_CASE for constants. Name factories `createX` or `makeX`. Do not prefix types with `I`.

**[MUST]** Name a type parameter for the role it plays: `Event`, `Command`, `BodySchema`. A single letter such as `T` tells the reader nothing about what the signature accepts. oxlint fails a name shorter than two letters or a name with a `T` prefix, such as `TEvent`. A vague name such as `Data` or `Item` passes the check, so choose a name a reviewer would accept.

```ts
const createEventLog = <Event>(deps: EventLogDeps): EventLog<Event> => { ... };
```

## Lambda

**[MUST]** Type handler events and results with `@types/aws-lambda`. Export `makeHandler(deps)` and parse the event against its schema before anything else. Wrap the handler with `instrument` from the telemetry package, so every invocation writes one wide event.
