# Contributing to Payments

This document defines how a change travels from a branch to production. The pipelines in `.github/workflows/` implement it. A change to this document changes the pipelines in the same commit.

## Branches

Payments uses trunk-based development. Every change goes straight to `main`. There are no pull requests and no shared or long-lived branches.

A local worktree branch is allowed, such as the `worktree-` branches that Claude Code creates. Never push it as a branch. Rebase its commits onto `origin/main` and push them with `git push origin HEAD:main`.

Commit small and often, at least once a day.

## Reviews

No review is required before a change lands, because there are no pull requests. A failing `bun verify` on the author's machine stops a push. A change to `core/` also needs `bun mutation` to pass.

A red build on `main` stops every deployment. The author fixes or reverts the change first.

## Merging

Nothing merges. Rebase the local commits onto `origin/main` and push them as a fast-forward. Give each commit a conventional-commit subject. Never create a merge commit. Never force-push `main`.

## Checks

Every push to `main` runs `bun verify`. It also runs:

- `bun mutation` on a change to `core/`.
- `cdk synth` and the stack and construct tests on a change to `infra/`.

The author runs the same checks locally before the push. A failing check stops the deployment.

## Environments

A change passes through two environments, one AWS account each:

1. **dev** (`payments-dev`)
2. **production** (`payments-production`)

There is no staging. A push to `main` builds one artefact. The pipeline deploys it to dev and runs the smoke tests against the acquirer sandbox. When they pass, the pipeline deploys the same artefact to production. A failed smoke test stops the pipeline.

## Approvals

No deployment waits for a person. Dev and production both deploy automatically once the checks and the dev smoke tests pass.

## Dependency updates

Every third-party version lives in the `catalog` in `package.json`.

No tool updates dependencies. A person changes a version in the catalog by hand, in a commit of its own, when a change needs it.

## What an agent may do

A push to `main` deploys to production, so an agent pushes only when a person asks. It pushes only after `bun verify` passes.

An agent may do these without asking:

- Create a worktree and a local branch.
- Change code, tests and documentation inside the scope of its task.
- Run `bun verify`, `bun mutation` and the read-only AWS commands that the `aws` skill lists.
- Commit locally.

An agent hands these to a person:

- Deciding to push to `main`.
- Any AWS command that changes state.
- Adding a third-party dependency.
- Changing a rule in ARCHITECTURE.md or the model in DOMAIN.md when the task does not ask for it.
- Anything that touches secrets or credentials.
