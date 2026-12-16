# Contributing to Payments

This document defines how a change travels from a branch to production. The pipelines in `.github/workflows/` implement it. A change to this document changes the pipelines in the same pull request.

## Branches

Every change starts on a short-lived branch off `main`. Name the branch `<type>/<issue>-<slug>` with a conventional-commit type, such as `feat/42-refund-api` or `fix/57-capture-amount`. A branch that Claude Code creates for a worktree keeps its `worktree-` name.

A branch lives no longer than 2 working days. Split larger work into several pull requests.

## Reviews

Every pull request needs one approving review from a code owner in `.github/CODEOWNERS`. The reviewer is a person and never the author.

These block a merge:

- A failing required check.
- A missing approval.
- An unresolved review conversation.
- A branch behind `main`.

## Merging

Pull requests merge by squash only, with a conventional-commit title. The approving reviewer or the author enables auto-merge once the pull request is approved. GitHub merges it when the checks pass and deletes the branch.

## Checks

Every pull request runs `bun verify`. It also runs:

- `bun mutation` on a change to `core/`.
- `cdk synth` and the stack and construct tests on a change to `infra/`.
- GitHub dependency review on a change to `package.json` or `bun.lock`. It fails on a known vulnerability.
- A title check for the conventional-commit format.

## Environments

A change passes through three environments, one AWS account each:

1. **dev** (`payments-dev`)
2. **staging** (`payments-staging`)
3. **production** (`payments-production`)

A merge to `main` builds one artefact. The pipeline deploys it to dev and runs the smoke tests against the acquirer sandbox. It then deploys the same artefact to staging and runs the smoke tests again. Production receives the same artefact after approval. A failed smoke test stops the pipeline.

## Approvals

Only production waits for a person. The `production` GitHub environment requires one approval from a code owner who did not merge the change. Dev and staging deploy automatically.

## Dependency updates

Every third-party version lives in the `catalog` in `package.json`.

Renovate opens updates weekly, on Monday morning. It changes the catalog and `bun.lock`. It waits until a version is at least 14 days old, which reduces the supply-chain risk. One pull request groups the minor and patch updates. Each major update gets its own pull request.

Every Renovate pull request goes through the normal review. None merges automatically. A security fix arrives as soon as it is published, still with review.

## What an agent may do

An agent may do these without asking:

- Create a worktree and a branch.
- Change code, tests and documentation inside the scope of its task.
- Run `bun verify`, `bun mutation` and the read-only AWS commands that the `aws` skill lists.
- Commit and push its own branch.
- Open a pull request.
- Reply to review comments with evidence and push the fixes.

An agent hands these to a person:

- Approving or merging a pull request, including enabling auto-merge.
- Resolving a review thread.
- Approving or starting a deployment.
- Any AWS command that changes state.
- Adding a third-party dependency.
- Changing a rule in ARCHITECTURE.md or the model in DOMAIN.md when the task does not ask for it.
- Anything that touches secrets or credentials.
