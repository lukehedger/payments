import { TOOLS } from './brief.ts';
// What each build step asks of its wren session. It imports no Node module, because the Claude Code mod imports it.
import { type Prior, type StepRecord, STEPS } from './build-plan.ts';
import type { ProjectKind, StepId } from './vocabulary.ts';

const GOALS: Readonly<Record<StepId, (kind: ProjectKind) => string>> = {
  core: () =>
    [
      'Build the core from DOMAIN.md. Follow ARCHITECTURE.md for its rules.',
      '1. Declare every command, event, status and invariant name from the tables in DOMAIN.md in core/vocabulary.ts.',
      '2. Write the state, command and event types at the path DOMAIN.md names. Derive their names from the vocabulary.',
      '3. Write the decider and evolve function, or the guard for CRUD, with the assertions DOMAIN.md describes.',
      '4. Add one property per invariant with the invariant helper in core/tests/, plus example tests for each transition.',
      'Run bun mutation as well as bun verify. Add tests until both pass.',
    ].join('\n'),
  shell: (kind) =>
    [
      'Build the shell around the core, as ARCHITECTURE.md lays out the request pipeline: the schemas at the boundary, the gate binding for each entity, the store behind its interface and the handlers for every synchronous operation and asynchronous flow in the Decisions section of ARCHITECTURE.md.',
      'Every handler parses its input with a schema and goes through the gate. The core stays pure.',
      ...(kind === 'migration'
        ? [
            'Build the routing config that docs/migration-plan.md names. It sends each route the plan lists to the new implementation and every other route to the previous one. Run the characterisation tests from docs/behaviour-catalogue.md against the new routes.',
          ]
        : []),
    ].join('\n'),
  infra: () =>
    'Build the stack in infra/ and its constructs in packages/constructs/, following the AWS strategy in ARCHITECTURE.md and the Decisions section: one stack per account, every resource named by its role in the data flow and the same template in every account. Add a test for each construct and for the stack.',
  pipelines: (kind) =>
    [
      'Build the GitHub Actions workflows that CONTRIBUTING.md describes: the checks it names, the deployment of the stack in infra/ through each environment and any approvals or dependency updates it asks for.',
      ...(kind === 'migration'
        ? [
            'The workflows live in .github/workflows/ at the repository root and carry the app directory as a prefix, as the existing CI workflow does. Each runs from the app directory and triggers only on changes inside it.',
          ]
        : []),
    ].join('\n'),
  'prepare-migration': () =>
    [
      'Prepare the migration by behaviour. Read the previous implementation outside this directory, docs/migration-plan.md and docs/parity-tests.md.',
      '1. Write docs/behaviour-catalogue.md. Give each observable behaviour of the previous implementation one entry with its trigger and inputs, its outputs, its side effects (writes, published events and calls to other systems), its errors and the parity test that pins it.',
      '2. Write one characterisation test per entry in parity/, a workspace package. Each test records what the previous implementation does today and runs unchanged against the new one.',
      '3. Mark each intended difference from docs/parity-tests.md in its entry, with the test that pins the new behaviour.',
    ].join('\n'),
};

export const BUILDER_DUTIES = [
  'You are a wren session that runs one step of the build plan. Claude Code started you in your own worktree from origin/main.',
  'Read CLAUDE.md, ARCHITECTURE.md and DOMAIN.md before you change anything, plus CONTRIBUTING.md once it exists. Stay inside your step.',
  'Run bun install, then bun verify, and fix what it reports. Commit on the worktree branch, then run git fetch origin main and git rebase origin/main. If the rebase brought in changes, run bun verify again.',
  'Push straight to main with git push origin HEAD:main. Never open a pull request and never force-push. If the push is rejected because main moved, fetch, rebase, verify and push again.',
  `Then call ${TOOLS.report} with your step, the outcome "shipped", the full SHA of the commit you pushed (git rev-parse HEAD) and a summary of two sentences or fewer.`,
  `If you cannot finish, call ${TOOLS.report} with the outcome "blocked" and the reason. Never end without a report.`,
].join('\n');

const ticketLine = (step: StepRecord): readonly string[] =>
  step.ticket === undefined
    ? []
    : [
        `Reference the ticket ${step.ticket} in the commit message, as the tickets skill describes.`,
      ];

/** A redo starts from origin/main, which already holds the work it refines. */
const refineLine = (prior: Prior | undefined): readonly string[] =>
  prior === undefined
    ? []
    : [
        `This step ran before and pushed ${prior.commit}${prior.summary === '' ? '.' : `: ${prior.summary}`} Its code is on origin/main. Read it and the changes since, then change what this attempt needs rather than building the step again.`,
      ];

export const builderPrompt = (step: StepRecord, kind: ProjectKind): string =>
  [
    `Step: ${step.id} (${STEPS[step.id].title}), attempt ${step.attempt}.`,
    GOALS[step.id](kind),
    ...refineLine(step.status === 'pending' ? step.prior : undefined),
    ...ticketLine(step),
    `Report with ${TOOLS.report} and step "${step.id}" when you are done.`,
  ].join('\n\n');
