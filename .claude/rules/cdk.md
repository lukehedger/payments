---
paths:
  - "infra/**"
  - "packages/constructs/**"
---

# CDK

The template ships no infrastructure. The team writes it when the shell first needs it. `ARCHITECTURE.md` sets which AWS primitives the system uses. This guide sets how the CDK code that provisions them is written. Read it before you add `infra/` or a construct.

## One stack, one environment per account

**[MUST]** Put all application infrastructure in one CDK stack in `infra/stack.ts`. Each environment, such as dev, acc and prod, is its own AWS account and holds one instance of the stack. Internal tools with no application routes may have their own stack.

The account separates the environments, so the stack knows nothing about them. Its name and every resource name are fixed. No name contains the environment, the account or the region. Instances differ through stack props only. The stack therefore synthesises the same template in every account, so every environment runs the same infrastructure as production. One stack also keeps each deployment atomic.

Settings that AWS holds once per account and region, such as API Gateway's CloudWatch role, live in the same stack, because the account holds no other instance.

## Layout

**[MUST]** One CDK app and one stack per account. No nested stacks.

```
infra/
  app.ts         # CDK app
  stack.ts       # the stack
  tests/
    stack.test.ts
  cdk.json       # "app": "bun app.ts"
```

`cdk.json` sits beside `app.ts`, so the CLI runs in `infra/` and writes `cdk.out` there. Add `cdk.out` to `.gitignore`. Paths in `stack.ts` resolve relative to `infra/`.

Pin `aws-cdk`, `aws-cdk-lib`, `constructs` and `esbuild` in the catalog. Run the CDK CLI from the pinned `aws-cdk` package through a `cdk` script, with no wrapper around it.

## App

**[MUST]** Keep `app.ts` minimal. Read every environment variable, throw an informative error when a required one is missing and pass the values to the stack as props. Set `env.account` and `env.region` from `CDK_DEFAULT_ACCOUNT` and `CDK_DEFAULT_REGION`, or from the pipeline's variables.

## Stack

**[MUST]** Type the stack's props by extending `StackProps`. Keep the constructor short and provision resources in named private methods.

**[MUST]** Keep infrastructure configuration in TypeScript props, never in separate JSON files.

## Environments

**[MUST]** A stack has no concept of stage. Express each difference between environments as an explicit, purposeful prop.

```ts
type AppStackProps = StackProps & {
  readonly enableBackups: boolean;
  readonly enableAlarms: boolean;
};
```

Never branch on `if (stage === 'prod')`.

## Constructs

Wire each AWS primitive the same way every time. A constructs package, `packages/constructs/`, holds one L3 construct per primitive. Each construct applies the defaults the architecture depends on, so the stack states only what differs. Extend a construct rather than add a raw resource beside it.

These four constructs come before the three uses that `.claude/rules/code-quality.md` asks an abstraction to wait for. `ARCHITECTURE.md` fixes the primitives in advance, so their use cases are known. Build each one when the stack first needs its primitive:

- **`LambdaFunction`** extends `NodejsFunction`. It applies ARM64, the current Node.js LTS runtime, a minified ESM bundle built by esbuild, active X-Ray tracing and its own log group with fixed retention. It requires `description`, `entry`, `functionName`, `memorySize` and `timeout`. An optional `durableConfig` makes it a durable function.
- **`Api`** is the one REST API. Each route maps a method and a path to a handler. Every route sits behind the API's authoriser unless it sets `public: true`. A protected route on an API with no authoriser fails the synth, so a missing authoriser never opens a route. The stage traces requests and writes JSON access logs without request or response payloads.
- **`Table`** extends `TableV2` with on-demand billing, point-in-time recovery and an AWS managed KMS key. A table with `deletionProtection` is retained when the stack is deleted.
- **`Monitoring`** holds the alarms the architecture depends on: API 5XX responses, each function's errors and the assertion alarm below. Each failure metric it takes alarms on one occurrence, for failures that no Lambda error shows. A composite alarm fires when any of them fires and notifies a topic on ALARM and OK. Create it only where someone acts on its alarms.

**[MUST]** Create every Lambda function with `LambdaFunction`, never a raw `NodejsFunction`.

**[SHOULD]** Group resources with a single role into a component construct named by its purpose, such as `OrderIntakeApi`.

**[MUST]** Do not create any other L3 construct until the pattern repeats in three or more places with the same defaults. Until then, use L2 constructs directly.

## Alarms

**[MUST]** Alarm on a single failed assertion. A metric filter on each function's log group counts the wide events with the `assertion_failed` outcome. One occurrence fires the alarm, so a broken invariant never hides among generic errors.

**[MUST]** Alarm on a durable execution that exhausts its retries. It records FAILED instead of throwing, so the Lambda `Errors` alarm cannot see it. Emit a failure metric of your own and pass it to `Monitoring`.

## Resources

**[MUST]** Give construct IDs PascalCase names that state the purpose: `PendingFraudAnalysisQueue`, not `Queue`.

**[MUST]** Give every resource a name and a description that explains its purpose instead of repeating its name.

**[MUST]** Enable X-Ray tracing wherever the service supports it.

**[MUST]** Treat a construct ID as permanent. Changing one replaces the resource. A replaced table loses its data. Check `cdk diff` for replacements before you rename.

**[MUST]** Share values with other stacks through `CfnOutput` and document each output in the service README.

## Tests

**[MUST]** Test the stack and each construct with `aws-cdk-lib/assertions`. Cover what joins resources together:

- **Configuration** of each resource and its integrations
- **Permissions** that let one resource call another
- **Payloads** passed between resources

**[MUST]** Synthesise the stack for two accounts in a test and assert that the templates are identical. A resource name built from the account or the environment then fails the test.

**[MUST]** Assert that a failed assertion fires an alarm and that a protected route without an authoriser fails the synth.

## Checks

**[MUST]** Give `infra/` and `packages/constructs/` their own layer rules in `.oxlintrc.json` when you add them. Give each new rule an anti-pattern row in `ARCHITECTURE.md`. `docs/fitness-functions.md` says how.
