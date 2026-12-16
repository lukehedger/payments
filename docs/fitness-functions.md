# Fitness functions

A fitness function is an automated check that the architecture still has a property it must keep. A rule that only a document states drifts as soon as nobody reads the document. A rule that a check enforces fails CI on the first change that breaks it. An agent then gets the failure and the fix in the same output.

Every rule in [ARCHITECTURE.md](../ARCHITECTURE.md) has a row in its anti-pattern table. The row names the check that catches a break, or says review when no check can.

## The checks this project ships

`bun verify` runs every check below except the mutation tests. `bun mutation` runs those.

| Check                        | Where                                                  | Enforces                                                                                                                            |
| ---------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Layer import rules           | `no-restricted-imports` overrides in `.oxlintrc.json`  | Each package imports only the layer below it. The core imports no workspace package and no SDK.                                     |
| Core globals                 | `no-restricted-globals` and `import/no-nodejs-modules` | The core reads no clock, environment or other global and does no I/O.                                                               |
| `deterministic-core`         | `tools/fitness/rules/deterministic-core.ts`            | The core never reaches `Math.random`, through an alias or a computed key either.                                                    |
| `checked-core`               | `tools/fitness/rules/checked-core.ts`                  | The core accepts no `unknown`, so it only sees parsed values.                                                                       |
| `no-undeclared-dependencies` | `tools/fitness/rules/no-undeclared-dependencies.ts`    | Every import is declared in the nearest `package.json`.                                                                             |
| `type-parameter-name`        | `tools/fitness/rules/type-parameter-name.ts`           | A type parameter names its role, never `T` or `TEvent`.                                                                             |
| `conditional-marker`         | `tools/fitness/rules/conditional-marker.ts`            | Each state-mode marker sits where the formatter cannot move it, so applying the state mode keeps and deletes the right lines.       |
| `max-lines`                  | `.oxlintrc.json`                                       | No TypeScript file is longer than 400 lines, so an agent reads it whole.                                                            |
| Lint probes                  | `tools/fitness/tests/lint-rules.test.ts`               | Each lint rule above still fails a deliberate violation.                                                                            |
| Domain drift                 | `tools/fitness/drift.ts`                               | DOMAIN.md and `core/vocabulary.ts` name the same commands, events, statuses and invariants.                                         |
| Invariant coverage           | `tools/fitness/invariants.ts`                          | Every invariant has a property test that ran and passed.                                                                            |
| Boundary type                | `Assert<Same<...>>` from `packages/schema/`            | A command schema accepts exactly the commands the core decides.                                                                     |
| Gate tests                   | `packages/gate/tests/`                                 | The gate persists nothing that the core has not checked.                                                                            |
| Store contract               | `packages/store/tests/contract/`                       | Two concurrent writes at the same version never both succeed.                                                                       |
| Stack tests                  | `infra/tests/stack.test.ts`                            | The stack synthesises the same template in every account and wires each resource to the next.                                       |
| Construct tests              | `packages/constructs/tests/`                           | Each construct applies its defaults, a failed assertion fires an alarm and a protected route without an authoriser fails the synth. |
| Mutation tests               | `core/stryker.config.json`                             | The core tests kill at least 80% of the mutants.                                                                                    |

`bun fitness` runs `tools/fitness/scripts/check.ts`, which runs domain drift and invariant coverage. oxlint loads the rules in `tools/fitness/rules/` as the `fitness` plugin.

## Add a check

Use the cheapest kind of check that can prove the rule. Try each kind in this order:

1. **An oxlint rule in `.oxlintrc.json`.** Use it when an existing oxlint rule can express the rule, such as `no-restricted-imports` for a layer boundary.
2. **A rule in the fitness plugin.** Use it when oxlint ships no rule for the pattern. Write it in `tools/fitness/rules/<name>.ts` with `defineRule` from `@oxlint/plugins`. Register it in `tools/fitness/rules/index.ts` and turn it on as `fitness/<name>` in `.oxlintrc.json`.
3. **A type.** Use it when the compiler can prove the rule, such as `Assert<Same<...>>` or a `Record` keyed by a union so a new member fails to compile.
4. **A fitness script.** Use it for a property of the whole repository, such as DOMAIN.md agreeing with the code. Write a module in `tools/fitness/` with its tests and call it from `tools/fitness/scripts/check.ts`.
5. **A test or an assertion.** Use it for a behaviour, such as a contract suite that every implementation passes, a gate test or an infrastructure assertion with `aws-cdk-lib/assertions`.

### Example: the layer rule for a new handler directory

The first handler in `api/` brings this override. A handler then cannot import the core, the store or an AWS SDK, so it cannot hold the logic those layers own.

```json
{
  "files": ["api/**"],
  "excludeFiles": ["api/**/tests/**"],
  "rules": {
    "no-restricted-imports": [
      "error",
      {
        "patterns": [
          {
            "group": [
              "@payments/*",
              "!@payments/schema",
              "!@payments/gate",
              "!@payments/telemetry",
              "!@payments/errors",
              "@aws-sdk/*"
            ],
            "message": "A handler parses the input, calls the gate and returns the result. Move any other logic down a layer."
          },
          {
            "group": ["bun", "bun:*", "!bun:test"],
            "message": "Bun is dev tooling only. Deployed code runs on Node.js."
          }
        ]
      }
    ]
  }
}
```

Add `api/**/*.ts` to the `include` list in `tsconfig.json` and `api` to the workspaces in `package.json` in the same change.

## Every new rule becomes a check

**[MUST]** When you add a rule to ARCHITECTURE.md, add the check that enforces it in the same change:

- **Write the check.** Choose the kind with the list above.
- **Prove that it fails.** Add a probe to `tools/fitness/tests/lint-rules.test.ts` for a lint rule. Add a test that feeds a violation to a fitness script. A check that never fails proves nothing.
- **Fail with a fix.** The message says what broke, which rule it breaks and how to fix it.
- **Add the row.** Name the check in the anti-pattern table in ARCHITECTURE.md. Write review only when no check can enforce the rule.

**[MUST]** Never weaken a check to get a change through. Change the rule in ARCHITECTURE.md deliberately, give the reason and change the check with it.
