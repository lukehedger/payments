# Architecture

This document defines the architecture of the system and the rules that keep its structure intact. Read [DOMAIN.md](DOMAIN.md) alongside it. DOMAIN.md defines the model. This document defines where the code that implements it lives and how it runs.

If a change genuinely needs a rule to change, update this document in the same change and give the reason. Do not erode a rule with small diversions.

## Engineering approach

Reliability comes first. Make everything observable, monitor and analyse it continuously and keep the system releasable at all times.

The architecture is Lambda-centric, with the fewest infrastructure components and third-party dependencies that do the job.

The domain is modelled as state transitions governed by rules (see DOMAIN.md). The rules live in a pure _functional core_. An _imperative shell_ of closed layers surrounds the core and does all I/O. Each layer can only call the layer directly below it. Every request that enters the shell becomes a command for the core or a read of an entity's state.

These properties let an agent verify its own work and reach near-deterministic outcomes:

- **Closed layers, split by domain.** Each layer only calls the layer below. Modules are split by domain, not by technical role (controllers, services).
- **Functional core, imperative shell.** Decisions are pure functions of state and input. I/O happens only in the shell.
- **Schema at the boundaries.** Every input and output is parsed against a schema where it enters or leaves the system. The core sees only parsed values.
- **Negative-space programming.** Illegal states are unrepresentable and unhandled cases fail to compile. Assertions state what must never happen at run time and fail loudly when it does. [Negative space](#negative-space) defines the rule.

The project starts with the core and the boundary around it: the core, the schema, the gate, the store contract, the errors and the telemetry. The shell's entry points and the infrastructure come later, when the system first needs them. They follow the rules below and `.claude/rules/cdk.md`.

## Core rules

### The shell runs every input through a fixed sequence of layers

```
API Gateway  ->  handler  ->  gate  ->  store
async event  ->     |          |      load, persist
                    v          v
                 schema       core
                 parse    decide, project
```

Every input takes this path, whether API Gateway or an async trigger delivers it. The handler parses the input into a command or a read. For a command, the gate asks the core for a decision and the store persists the decision. For a read, the gate loads the state and returns it.

Shell layers only call the layer below. Skipping a layer or calling upward removes the separation that makes each layer testable and replaceable on its own.

The schema and the core sit outside the chain. A handler calls the schema to parse the input. The gate is the only caller of the core. The core calls nothing.

### Handlers stay thin

A handler parses the event with its schema, calls the binding of the gate for the entity and returns or throws the result. It holds no business logic, no direct SDK calls and no error classification. `classifyError` in the errors package classifies every failure in one place. A transport maps the classification to its own answer, such as an HTTP status.

Wrap every handler with `instrument` from the telemetry package. It writes the one wide event for the invocation and records its outcome. Every entry point keeps its own Lambda function, so each one has its own permissions, alarms and metrics.

Handlers export `makeHandler(deps)` so tests inject inline fakes. A handler that is hard to fake has absorbed logic from a lower layer.

The first handler in a new directory, such as `api/` or `async/`, brings a layer rule in `.oxlintrc.json`. The rule lets a handler import only the schema, the gate, the telemetry and the errors packages, plus the adapter packages its effects need: `packages/acquirer/` for the acquirer and `packages/effects/` for durable function starts and published events. An adapter keeps the SDK call out of the handler and knows nothing of the core. [docs/fitness-functions.md](docs/fitness-functions.md) says how to add it.

### State changes go through the core

The core validates every state transition with a pure function. Only the core enforces lifecycle validity and domain rules.

The gate in `packages/gate/` runs every state change in three steps. It loads the current state from the store. It passes the state and the command to the core, which returns a decision. It persists an approved decision with a conditional write and returns a rejection unchanged. The binding of the gate for each entity, such as `packages/gate/order.ts`, raises a rejection as a `DecisionRejectedError` and a lost race as a `ConflictError`. The core never calls the store or performs any other I/O. Persistence sits behind the store interface in `packages/store/`. Every store implementation passes one contract suite, which includes two concurrent writes at the same version.

State is an append-only stream of immutable events. Current state is a projection of those events and is never stored or mutated in place. Append-only removes write conflicts, gives a complete audit trail and makes commands idempotent. The gate projects the new events through `evolve` before it appends them, so an event that fails a core assertion never reaches the stream.

### Reads go through the gate

The binding of the gate for each entity owns that entity's state. It guards every change to the state and serves every read of it. A read loads the state from the store and returns it. It never calls the decider, because a read changes nothing. A read of an entity that does not exist raises a `NotFoundError`.

The gate already loads the state for every command, so a read reuses that load. The result is one definition of current state: a read shows the state that the next command is decided against. A second path from storage to state, such as a handler that replays events itself, can drift from it.

A binding may call the read of another entity's binding to fetch a fact for a decision. These calls stay inside the gate layer, so the closed-layer rule allows them. Pass the other binding in through the deps.

A query across entities, such as a list or a search, needs a read model. A read model is a table that a stream consumer keeps up to date, so it is an architectural decision (see AWS strategy). Do not serve such a query by loading every entity through the gate.

### External calls stay outside the decision

The core decides on the facts it receives. A fact from an external system, such as a price or a verification result, is shell work. Fetch it in the binding of the gate for the entity, before the gate reads the state. Pass it to the core as a field of the command, the same way the shell passes the time.

The state of another entity is a fact too. The conditional write protects only the entity that the gate writes. The other entity can change between the read and the write. An invariant that spans entities therefore needs its own way to hold. DOMAIN.md names each one and the way it holds:

- **Inside one entity** - the two things that must agree become one entity.
- **In one transaction** - the write checks the version of the other entity in the same transaction. The store interface and its contract suite gain the check.
- **Eventually** - a durable function checks the invariant after the write and compensates. The invariant can break for a short time.

An effect that must follow an approved decision, such as a notification, runs in an async handler from the persisted outcome. Never make it inline in the same request after the gate returns. A failure there leaves the decision persisted and the effect lost.

### Schemas are the only contract

Schemas in `packages/schema/` define every shape that enters or leaves the system. They produce the compile-time types and the runtime validation. Do not hand-write types that duplicate a schema, hand-edit generated output or validate ad hoc in a handler.

### The boundary parses straight into the core's commands

The schema of a command parses each input into one of the core's commands. The command schema and the core's command type must accept the same values. Assert it beside the schema with `Assert<Same<z.infer<typeof schema>, Command>>` from the schema package, so a command on one side only fails to compile. Never widen a union to `string`, cast away exhaustiveness or add a default case that hides an unhandled member.

### The core never sees unchecked data

Every value reaches the core already parsed, so the core's types describe checked values and the core never checks a shape again. The shell parses each value at the boundary where it enters:

- **Inputs** - the handler's schema parses each event into a command.
- **Stored state** - the store parses each event or record it reads, with the parse function that the binding of the gate for the entity passes in.
- **External facts** - the binding parses each fact before it adds the fact to a command.

The core accepts no `unknown`, imports no Zod and reads no `JSON`. oxlint enforces this in `core/` outside `core/tests/`, with the `checked-core` rule of the fitness plugin in `tools/fitness/rules/` for `unknown`. `.claude/rules/typescript.md` sets how to write a parse.

### The core is deterministic

The same state and command always produce the same decision. The core reads no clock, random source, identifier generator, environment, timer or other global. The shell generates those values and passes them in with the command. oxlint enforces this in `core/`, with the `deterministic-core` rule of the fitness plugin in `tools/fitness/rules/` for `Math.random`. `tools/fitness/tests/lint-rules.test.ts` proves each of these rules still fails a violation.

### The code and DOMAIN.md share one vocabulary

`core/vocabulary.ts` declares every command, event, status and invariant name that DOMAIN.md defines. Derive the core's name unions from it. Never redeclare a name as a string literal elsewhere. The domain drift fitness function fails when a name exists on one side only, so a change to the model updates both in the same change.

### Reliability comes from observability, not retry machinery

Every invocation emits one wide structured event with all the context gathered during the request. Tracing, metrics and DLQ alarms complete the picture. A failed assertion has its own alarm, so a broken invariant never hides among generic errors. `classifyError` gives it the `assertion_failed` outcome, `instrument` records that outcome on the wide event and an alarm fires on a single occurrence. `.claude/rules/cdk.md` sets the alarm. Do not add bespoke retry frameworks, reconciliation jobs or shadow state. Idempotent writes plus observability are the reliability strategy.

### Dependencies stay minimal

Add a library only when it solves a real problem that a small amount of internal code cannot. Pin shared versions in the root `package.json` catalog. Prefer small focused packages over frameworks.

## Negative space

Negative-space programming states what must never happen, so that a broken state fails to compile or fails loudly instead of spreading. Every module states its negative space. The core states the most, because its decisions are the ones that must be right.

Push each guarantee as early as it can go:

1. **Types.** A discriminated union makes an illegal state unrepresentable. A brand stops one kind of value passing for another. An exhaustive branch makes a new union member fail to compile. `.claude/rules/typescript.md` lists the techniques.
2. **Assertions.** Assert what the types cannot rule out with `assert` and `unreachable` from `core/assert.ts`. Assert a core function's preconditions where it starts. Assert a state's postconditions in the function that builds the state, so every path to the state checks them. `unreachable` ends every exhaustive `switch` in the core and the gate.
3. **Rejections.** A case that a valid command can reach is a rejection, never an assertion. `.claude/rules/typescript.md` sets how to choose between them by asking who can cause the case.

A failed assertion throws `AssertionError`. Never catch it to carry on. The gate persists nothing, because it checks the new state before it writes. `classifyError` gives the failure the `assertion_failed` outcome. The wide event records it and the assertion alarm pages someone.

The checks hold the negative space in place. The property tests generate command histories that try to reach each forbidden state. The mutation tests fail when an assertion or a rejection can be removed without a test noticing. [docs/correctness-strategy.md](docs/correctness-strategy.md) lists each check.

## AWS strategy

Keep the AWS surface area small. Every new primitive is one more thing to operate, monitor and reason about. Wire each primitive the same way every time.

- **Sync** - Lambda behind one API Gateway REST API. No always-on compute or containers. Handlers run on Node.js and are bundled with esbuild through CDK's `NodejsFunction`.
- **Async** - Lambda durable functions for long-running, multi-step or callback-driven work.
- **State** - DynamoDB, single-table per store, reached only through the store package.
- **Infrastructure** - CDK, standardised through L3 constructs that apply tracing, IAM, log groups and alarms. `.claude/rules/cdk.md` sets the stack, the constructs and the alarms.

Any other async mechanism (SQS queue, S3 trigger, DynamoDB Stream consumer, EventBridge bus) is an architectural decision, not a routine addition. Each must earn its place:

- **Queue** - the work has no second copy anywhere, so a failed attempt must come back on its own.
- **S3 trigger** - the object is the unit of work. Re-putting it is the replay. Scope it to a key prefix.
- **Stream consumer** - every change it reacts to lands in one table, so subscribing beats a call at each write site.
- **Event bus** - consumers outside the system need a contract behind its own trust boundary.

## Codebase structure

- `core/` - the functional core: state, transitions and domain rules
- `packages/` - the boundary around the core: schema, gate, store, errors and telemetry, plus the acquirer and effects adapters and the CDK constructs
- `tools/` - repo-internal CLIs that agents run: the fitness functions, the status line and the wren plugin
- `docs/` - strategy documents and agent design

The shell adds these directories when it first needs them:

- `api/` - thin Lambda handlers behind API Gateway
- `async/` - handlers for durable functions, queues, schedules and streams
- `infra/` - the CDK app, laid out as `.claude/rules/cdk.md` sets, and in `infra/smoke/` the smoke tests that the pipeline runs against dev

Each top-level directory and each package holds its modules directly, with no `src/` directory between. A handler lives at `api/<resource>/<operation>.ts` (such as `api/orders/read-order.ts`), the core model at `core/<entity>.ts`, the binding of the gate for an entity at `packages/gate/<entity>.ts` and a package's entry point at `packages/<name>/index.ts`. Tests sit beside the modules in `tests/`.

## Stack

The `catalog` in the root `package.json` pins every version. This section names each tool and the rule for its use.

- **TypeScript** - the only language, in strict mode. `bun check` checks the types and reports the same errors as `tsc`. It emits nothing.
- **Node.js** - the runtime of all deployed code, on Lambda.
- **Bun** - package manager, test runner and script runner. Bun is dev tooling only. Deployed code runs on Node.js, so it never imports `bun:` modules or uses the `Bun` global.
- **Turbo** - runs each task across the workspaces in dependency order. It caches the results, so an unchanged package is not checked again.
- **oxlint and oxfmt** - the only linter and the only formatter. oxlint's import rules enforce the layer boundaries in this document, so a layer that imports past the one below it fails CI. The fitness plugin in `tools/fitness/rules/` adds the rules that oxlint does not ship. oxlint runs the plugin under Bun, which loads TypeScript.
- **Zod** - the only schema library. Each schema produces the compile-time type through `z.infer` and the runtime validation.
- **AWS CDK** - defines all infrastructure in TypeScript, in `infra/`. `.claude/rules/cdk.md` sets how.
- **DynamoDB** - holds all domain state, behind the store interface.
- **fast-check** - property-based tests for the core. Each invariant in DOMAIN.md has a property, declared with the `invariant` helper in `core/tests/`, that holds for every generated command. The fitness functions run the core tests and count a property only when it ran and passed.
- **Stryker** - mutation tests for the core. A change to the core passes only when its tests kill at least 80% of the mutants.
- **Powertools for AWS Lambda** - Logger emits the one wide event per invocation. Tracer sends traces to X-Ray. Metrics publishes CloudWatch metrics. The telemetry package wraps all three. Do not log, trace or publish metrics any other way.

## Extending the system

Common changes are additive and touch a small, predictable set of places. A change that edits many files or reaches across layers is a signal to stop and check it against the rules.

- **New command** - a name in DOMAIN.md and `core/vocabulary.ts`, a case in the decider, a member of the command schema and tests. Handlers and infrastructure stay unchanged.
- **New external fact** - a call in the binding of the gate for the entity and a field on the command that carries the result.
- **New entry point** - a handler wrapped with `instrument` and its resources in the stack. A handler in a new directory also needs its layer rule.
- **New read** - a `read` on the binding of the gate for the entity and a schema for its input.
- **New query across entities** - a read model, which is an architectural decision.
- **New rule** - a check that enforces it and a row in the anti-pattern table. [docs/fitness-functions.md](docs/fitness-functions.md) says how.
- **Shared code** - an existing package where it fits. Create a package only for a distinct responsibility.

## Decisions

The architecture interview records the decisions this project made within the rules above: its synchronous operations, its asynchronous flows, its callers, its accounts, its AWS services, its service levels and its data retention.

### State mode

The core keeps each payment as an append-only stream of events. Finance and audit need the full history of every authorisation, capture and refund. The stream gives that history without a second store.

### Synchronous operations

The REST API answers these operations synchronously:

| Operation                        | Route                                |
| -------------------------------- | ------------------------------------ |
| Initiate a payment               | `POST /payments`                     |
| Request a capture                | `POST /payments/{paymentId}/capture` |
| Cancel a payment                 | `POST /payments/{paymentId}/cancel`  |
| Request a refund                 | `POST /payments/{paymentId}/refunds` |
| Read a payment                   | `GET /payments/{paymentId}`          |
| List the payments of an order    | `GET /payments?orderId={orderId}`    |
| Receive an acquirer notification | `POST /acquirer/notifications`       |

A command answers `202` with the new status once the gate has persisted the decision. Initiation also returns the payment id and, for a bank transfer, the transfer reference. No answer waits on the acquirer. The call to the acquirer runs asynchronously after the decision.

The notification endpoint turns each acquirer notification into a command and persists the decision. It then answers `200`, so the acquirer stops retrying.

### Asynchronous flows

One DynamoDB Stream consumer on the payments table reacts to every appended event. It starts a durable function for each effect:

| Event                                     | Durable function                                         |
| ----------------------------------------- | -------------------------------------------------------- |
| `payment_initiated` for a card            | Requests the authorisation from the acquirer             |
| `capture_requested`                       | Requests the capture from the acquirer                   |
| `payment_cancelled` on an authorised card | Voids the authorisation at the acquirer                  |
| `refund_requested`                        | Requests the refund from the acquirer                    |
| `payment_initiated`                       | Waits until the expiry time, then sends `expire_payment` |

Each durable function passes the payment id or the refund id to the acquirer as its idempotency key. A retry therefore never authorises, captures or refunds twice. The function sends the result back through the gate as a command, such as `confirm_capture` or `fail_capture`. The decider rejects `expire_payment` when the payment has already moved on, so the expiry timer needs no cancellation.

Acquirer notifications arrive on the notification endpoint. They carry authorisation results, settlements, bank transfer funds and refund results. Each one becomes a command on the same path as every other write.

The same stream consumer publishes each payment event to the order and finance services.

### Callers

- **Order service** - calls every command and read.
- **Finance service** - calls the reads only.
- **Acquirer** - calls the notification endpoint only.

The order and finance services authenticate with IAM (SigV4). API Gateway IAM authorisation admits the roles that the API resource policy names in their accounts.

The notification handler verifies the HMAC signature of each notification with the shared secret in Secrets Manager before it parses the body. It rejects an unsigned or wrongly signed notification with a `401`. The check sits in the handler, not in a Lambda request authoriser, because API Gateway never passes the request body to an authoriser.

The storefront never calls Payments. It tokenises the card with the client SDK of the acquirer and passes the card token to the order service. No card number reaches Payments.

### Accounts

| Environment | Account               | Region    |
| ----------- | --------------------- | --------- |
| Development | `payments-dev`        | eu-west-2 |
| Production  | `payments-production` | eu-west-2 |

Each account holds one stack. There is no staging account. The account ids live in the configuration of the CDK app, never in a stack or resource name. The system runs in one region. Point-in-time recovery and a redeploy cover recovery.

### AWS services

The stack adds three services beyond API Gateway, Lambda with durable functions and the DynamoDB table:

- **DynamoDB Stream** - every event lands in the payments table. One subscription therefore starts every effect and every publish, with no call at each write site.
- **EventBridge bus** - the order and finance services sit in other accounts behind their own trust boundary. They need a versioned contract for payment events.
- **Secrets Manager** - holds the API key of the acquirer and the HMAC secret for notifications.

The system rejects these services:

- **SQS** - the event stream is the durable second copy of each effect. Durable functions retry the call.
- **S3** - the acquirer reports each settlement as a notification, never as a file.
- **A customer-managed KMS key** - Payments stores no card data. The default DynamoDB encryption meets the requirement.

### Service levels

| Measure                                           | Target                    |
| ------------------------------------------------- | ------------------------- |
| Payments a month                                  | About 500,000             |
| Peak initiations                                  | 50 a second, during sales |
| API latency, p99, without the acquirer            | Under 300 ms              |
| Notification endpoint latency, p99                | Under 1 second            |
| Delay from a decision to its acquirer call, p99   | Under 2 seconds           |
| Availability of the API and notification endpoint | 99.95% a month            |
| Acknowledged writes lost                          | None                      |
| Recovery time                                     | Under 1 hour              |

The notification target sits below the acquirer timeout, so the acquirer never retries a notification that succeeded.

### Data retention

| Data                       | Kept for                     |
| -------------------------- | ---------------------------- |
| Payment events and context | 7 years after the last event |
| Idempotency records        | 24 hours                     |
| Lambda logs                | 30 days                      |
| Point-in-time recovery     | 35 days                      |

HMRC rules require finance to keep payment records for 6 years. The extra year covers audits. A DynamoDB TTL deletes each record when its period ends.

Payments never stores a card number, an expiry date or a security code. It holds the card token of the acquirer, the order id and the amounts. It holds no customer PII, so no deletion request applies to it.

## Anti-patterns

Each row names the check that catches the anti-pattern. A row marked review has no check yet, so a reviewer must catch it. Replace review with a check wherever one is possible. [docs/fitness-functions.md](docs/fitness-functions.md) says how.

| Anti-pattern                                                                                      | Caught by                                                                                                                                               |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second application stack definition, or infrastructure split per feature or per environment     | Review                                                                                                                                                  |
| A stack or resource name built from the environment or the account                                | Stack test: `synthesises the same template in every account` in `infra/tests/stack.test.ts`                                                             |
| Infrastructure that imports application code, or a construct that imports a workspace package     | oxlint layer import rules for `infra/` and `packages/constructs/`                                                                                       |
| A protected route on an API with no authoriser                                                    | Constructs test: `fails the synth when a protected route has no authoriser` in `packages/constructs/tests/api.test.ts`                                  |
| Business logic or lifecycle handling in a handler                                                 | Review. The layer rule for each handler directory stops a handler importing the core, the store or an AWS SDK.                                          |
| A read that loads or projects state outside the gate                                              | oxlint layer import rules                                                                                                                               |
| A read sent through the decider as a command                                                      | Review                                                                                                                                                  |
| An invariant that spans entities, with no way to hold it named in DOMAIN.md                       | Review                                                                                                                                                  |
| A query across entities served by loading every entity through the gate                           | Review                                                                                                                                                  |
| A layer calling upward or skipping the layer below                                                | oxlint layer import rules                                                                                                                               |
| State changed anywhere but through the gate and the core                                          | oxlint layer import rules. Among the packages, only the gate may import the store. Only the gate and the schema may import the core.                    |
| The core calling the store or performing any other I/O                                            | oxlint core rules                                                                                                                                       |
| Unchecked data in the core, such as an `unknown` parameter, a Zod parse or `JSON.parse`           | oxlint core rules and the `checked-core` rule. `tools/fitness/tests/lint-rules.test.ts` proves they still fail each violation.                          |
| A store read that returns data it has not parsed                                                  | Review. Give each durable store a parse function in its deps.                                                                                           |
| A clock, random value, identifier or other global read in the core                                | oxlint core rules and the `deterministic-core` rule. `tools/fitness/tests/lint-rules.test.ts` proves they still fail each violation.                    |
| A state persisted before the core has checked it                                                  | Gate unit tests                                                                                                                                         |
| A store write that lets two concurrent writers both succeed                                       | Store contract tests against the in-memory implementations                                                                                              |
| An external call or effect made after the decision in the same request                            | Review                                                                                                                                                  |
| Hand-written types that duplicate a schema                                                        | Review                                                                                                                                                  |
| A command schema that accepts other commands than the core decides                                | Type check: the `Assert<Same<...>>` beside the schema                                                                                                   |
| A widened union or default case that hides an unhandled member                                    | Review                                                                                                                                                  |
| Bespoke retry, reconciliation or shadow-state infrastructure                                      | Review                                                                                                                                                  |
| A new async mechanism added as if it were routine                                                 | Review                                                                                                                                                  |
| A dependency added to save a few lines of internal code                                           | Review                                                                                                                                                  |
| A package that imports a dependency its `package.json` does not declare                           | The fitness plugin: `no-undeclared-dependencies`                                                                                                        |
| A name in DOMAIN.md that the core does not declare, or the reverse                                | Fitness functions: domain drift                                                                                                                         |
| An invariant without a property that runs, such as a skipped or commented-out one                 | Fitness functions: invariant coverage                                                                                                                   |
| Core tests that still pass when the core's behaviour changes                                      | Mutation tests                                                                                                                                          |
| An `AssertionError` caught so the code can carry on                                               | Review                                                                                                                                                  |
| An assertion that a valid command can trigger, or a rejection that only a bug can trigger         | Review                                                                                                                                                  |
| A failed assertion classified as an ordinary server error                                         | Errors unit tests                                                                                                                                       |
| An assertion failure that raises no alarm                                                         | Constructs test: `fires an alarm on a single failed assertion`. The stack test checks that every function has the alarm.                                |
| A `src/` directory anywhere in the project                                                        | Review                                                                                                                                                  |
| A TypeScript file longer than 400 lines                                                           | oxlint: `max-lines`                                                                                                                                     |
| A file that holds more than one responsibility                                                    | Review                                                                                                                                                  |
| A type parameter named `T` or with a `T` prefix                                                   | The fitness plugin: `type-parameter-name`                                                                                                               |
| A type parameter with a vague name, such as `Data`                                                | Review                                                                                                                                                  |
| A state-mode marker that the formatter can move, or that sits inside a statement                  | The fitness plugin: `conditional-marker`. The architecture interview runs `bun lint` before it applies the state mode, then `bun lint` and `bun types`. |
| A build step that starts before its required interviews complete or before its dependencies merge | The orchestrator tests: `the build gate` and `the step order` in `tools/wren/tests/build-plan.test.ts`                                                  |
| A build step that two sessions start, from one Claude Code process or from several                | The orchestrator test: `claims each runnable step once` in `tools/wren/tests/claim-race.test.ts`                                                        |
