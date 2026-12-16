# Payments

Payments takes card and bank-transfer payments for the storefront. It settles each payment with the acquirer. The order and finance services depend on it for the state of each payment.

## Start

Install the Bun version that `packageManager` in `package.json` names. Then install the dependencies and run the checks:

```sh
bun install
bun verify
```

## Layout

| Directory   | Holds                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| `core/`     | The functional core: state, transitions and domain rules                                                          |
| `packages/` | The boundary around the core: schema, gate, store, errors and telemetry, plus the adapters and the CDK constructs |
| `api/`      | The Lambda handlers behind API Gateway                                                                            |
| `async/`    | The stream consumer and the durable functions                                                                     |
| `infra/`    | The CDK app and its one stack                                                                                     |
| `tools/`    | The fitness functions, the status line and the wren plugin                                                        |
| `docs/`     | Strategy documents                                                                                                |

## Deploy

Each account holds one instance of the `payments` stack. Run the CDK CLI from `infra/` with `bun run cdk`. The app reads these environment variables and stops with an error when one is missing:

| Variable                        | Holds                                                     |
| ------------------------------- | --------------------------------------------------------- |
| `CDK_DEFAULT_ACCOUNT`           | The account to deploy to                                  |
| `CDK_DEFAULT_REGION`            | The region to deploy to                                   |
| `ACQUIRER_BASE_URL`             | The base URL of the acquirer API, the sandbox in dev      |
| `ORDER_SERVICE_ROLE_ARN`        | The role of the order service, which calls every route    |
| `ORDER_SERVICE_EVENT_BUS_ARN`   | The bus of the order service, which receives the events   |
| `FINANCE_SERVICE_ROLE_ARN`      | The role of the finance service, which calls the reads    |
| `FINANCE_SERVICE_EVENT_BUS_ARN` | The bus of the finance service, which receives the events |

The stack creates the secrets `payments/acquirer-api-key` and `payments/acquirer-notification-signing` with generated values. Set the real values in Secrets Manager after the first deploy.

### Outputs

| Output                | Holds                                                       |
| --------------------- | ----------------------------------------------------------- |
| `ApiUrl`              | The base URL of the payments API, including the `v1` stage  |
| `PaymentEventsBusArn` | The bus that publishes every payment event                  |
| `AlarmTopicArn`       | The topic that the composite alarm notifies on ALARM and OK |

### Pipeline

`.github/workflows/pipeline.yml` runs the checks and the deployments that [CONTRIBUTING.md](CONTRIBUTING.md) describes on each push to `main`. It synthesises one cloud assembly for each account from the same commit. It deploys the dev assembly, runs the smoke tests in `infra/smoke/` and then deploys the production assembly.

The pipeline reads each value as a GitHub repository variable. Set each `<ENV>_` variable once as `DEV_` and once as `PRODUCTION_`:

| Variable                              | Holds                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `<ENV>_AWS_ACCOUNT_ID`                | The account of the environment                                             |
| `<ENV>_DEPLOY_ROLE_ARN`               | The role that the pipeline assumes through GitHub OIDC to run `cdk deploy` |
| `<ENV>_ACQUIRER_BASE_URL`             | The value of `ACQUIRER_BASE_URL` above                                     |
| `<ENV>_ORDER_SERVICE_ROLE_ARN`        | The value of `ORDER_SERVICE_ROLE_ARN` above                                |
| `<ENV>_ORDER_SERVICE_EVENT_BUS_ARN`   | The value of `ORDER_SERVICE_EVENT_BUS_ARN` above                           |
| `<ENV>_FINANCE_SERVICE_ROLE_ARN`      | The value of `FINANCE_SERVICE_ROLE_ARN` above                              |
| `<ENV>_FINANCE_SERVICE_EVENT_BUS_ARN` | The value of `FINANCE_SERVICE_EVENT_BUS_ARN` above                         |
| `ACQUIRER_SANDBOX_CARD_TOKEN`         | A card token that the acquirer sandbox authorises, for the smoke tests     |

Each account must be bootstrapped for CDK. Its deploy role trusts the GitHub OIDC provider for the GitHub environment of the same name, `dev` or `production`, and may assume the CDK bootstrap roles. Neither environment has a required reviewer, because no deployment waits for a person.

The smoke tests call the API as the dev order service, because the API admits only the roles its resource policy names. The dev order service role must therefore also trust the GitHub OIDC provider for the `dev` environment.

## Documents

- [DOMAIN.md](DOMAIN.md) defines the domain model: its language, statuses, transitions and invariants.
- [ARCHITECTURE.md](ARCHITECTURE.md) defines where the code lives, how it runs and the anti-patterns each check catches.
- [docs/correctness-strategy.md](docs/correctness-strategy.md) lists each check and what it proves.
- [docs/fitness-functions.md](docs/fitness-functions.md) lists the fitness functions and says how to add one.
- [CLAUDE.md](CLAUDE.md) holds the instructions for coding agents.
