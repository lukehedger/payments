# Payments

Payments takes payment requests from internal services. It authorises and captures each payment through an external payment provider. It records the lifecycle of each payment from request to settlement or refund. Checkout and billing services depend on it to take money. Finance depends on its records to reconcile accounts.

## Start

Install the Bun version that `packageManager` in `package.json` names. Then install the dependencies and run the checks:

```sh
bun install
bun verify
```

## Interviews and build

The wren plugin runs the arca orchestrator. It records five interviews and a build plan in `.arca/arca.db`, a SQLite file in the primary checkout that every worktree shares. The band above the prompt shows the progress. `/arca` opens the detail in a pane.

| Interview      | Writes                                           |
| -------------- | ------------------------------------------------ |
| `domain`       | `DOMAIN.md`                                      |
| `architecture` | `ARCHITECTURE.md` with the state mode it chose   |
| `ticketing`    | `.claude/skills/tickets/SKILL.md`                |
| `sdlc`         | `CONTRIBUTING.md` and `AGENTS.md`                |
| `migration`    | `docs/migration-plan.md`, `docs/parity-tests.md` |

Only a migration needs the `migration` interview. Run `/interview start <interview>` in any order. `/interview pause`, `/interview resume` and `/interview redo` stop an interview, continue it at its next unanswered question or start it again. Each interview writes its outputs in a worktree. Merge them to `main`.

`/build start` refuses until every interview is complete and its outputs are on `origin/main`. It offers one ticket per step through the tickets skill. Each step then runs as a wren session in its own worktree and opens a pull request: core, shell, infra and pipelines, plus prepare-migration for a migration. A step starts once the pull requests of the steps it depends on merge. `/build` continues the plan, `/build retry <step>` runs a failed step again and `/build merged <step>` completes a step whose merge the plugin cannot see.

## Commands

| Command        | Does                                                                        |
| -------------- | --------------------------------------------------------------------------- |
| `bun verify`   | Runs lint and format, the type check, the fitness functions and unit tests. |
| `bun mutation` | Runs the mutation tests on `core/`.                                         |

## Worktrees

wren makes every change in a Claude Code worktree, so your own checkout stays as you left it. The wren plugin in `tools/wren/` refuses changes in the primary checkout until wren calls `EnterWorktree`. Before each new worktree, the plugin fetches `origin/main`, so the worktree starts from the latest code. Push `main` to `origin` before the first session. If the fetch fails, the plugin refuses the worktree.

Claude Code creates each worktree in `.claude/worktrees/` and offers to keep or remove it when the session ends. To copy gitignored files such as `.env` into each new worktree, list them in `.worktreeinclude`. The file uses `.gitignore` syntax. Run `/plugin` to check that the wren plugin is enabled. If it is not, restart Claude Code once.

## Shell commands

The wren plugin refuses destructive Git and file commands, such as a force push or `git reset --hard`. It asks you before a recursive removal, `sudo`, `chmod 777` or a recursive `chown`. It refuses every AWS CLI call outside the read-only list in the `aws` skill.

## Layout

| Directory   | Holds                                                                   |
| ----------- | ----------------------------------------------------------------------- |
| `core/`     | The functional core: state, transitions and domain rules                |
| `packages/` | The boundary around the core: schema, gate, store, errors and telemetry |
| `tools/`    | The fitness functions, the status line and the wren plugin              |
| `docs/`     | Strategy documents                                                      |

The shell adds `api/`, `async/` and `infra/` when it first needs them. [ARCHITECTURE.md](ARCHITECTURE.md) sets what each one holds.

## Documents

- [DOMAIN.md](DOMAIN.md) defines the domain model: its language, statuses, transitions and invariants.
- [ARCHITECTURE.md](ARCHITECTURE.md) defines where the code lives, how it runs and the anti-patterns each check catches.
- [docs/correctness-strategy.md](docs/correctness-strategy.md) lists each check and what it proves.
- [docs/fitness-functions.md](docs/fitness-functions.md) lists the fitness functions and says how to add one.
- [CLAUDE.md](CLAUDE.md) holds the instructions for coding agents.
