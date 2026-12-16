// The build commands of the orchestrator CLI. The Claude Code mod spawns the sessions and reports back through them.
import { ticketOffer } from './brief.ts';
import {
  buildGate,
  isWatching,
  planFor,
  runnableSteps,
  type StepRecord,
  STEPS,
  stepState,
} from './build-plan.ts';
import { builderPrompt } from './builder.ts';
import { type Display, displayOf } from './display.ts';
import { readInterviews } from './interview-commands.ts';
import type { Outcome } from './interview.ts';
import {
  type MainDeps,
  readySteps,
  unmergedRefusal,
} from './main-readiness.ts';
import { ok, type Result, refusal } from './result.ts';
import type { Claim } from './rpc.ts';
import {
  claimStep,
  failStep,
  mergeStep,
  releaseStep,
  ticketStep,
} from './step-transitions.ts';
import type { Store } from './store.ts';
import type { StepId } from './vocabulary.ts';

export type PullRequestState = 'open' | 'merged' | 'closed';

export type PullRequestView = {
  readonly state: PullRequestState;
  /** The head branch, which a session that addresses review feedback pushes to. */
  readonly branch: string;
  /** What git fetches the branch from and pushes it to: origin, or a fork's URL. Absent when the fork is gone. */
  readonly remote?: string;
};

export type BuildDeps = MainDeps & {
  readonly viewPullRequest: (
    url: string,
  ) => Promise<PullRequestView | undefined>;
  readonly newClaimId: () => string;
  /** The time as an ISO string, which dates each claim. */
  readonly now: () => string;
};

/** A claim older than this lost its spawn, such as when Claude Code stopped between the claim and the session. */
export const CLAIM_LEASE_MS = 5 * 60_000;

type ViewDeps = Pick<BuildDeps, 'store' | 'kind'>;

const snapshotOf = (deps: ViewDeps) => ({
  kind: deps.kind,
  interviews: readInterviews(deps.store),
  isBuildStarted: deps.store.readBuildStart() !== undefined,
  isAutoAdvance: deps.store.isAutoAdvance(),
  steps: deps.store.readSteps(),
});

export const showDisplay = (deps: ViewDeps): Display =>
  displayOf(snapshotOf(deps));

/** Whether the periodic tick has work. A build that is not armed has none, because nothing may spawn yet. */
export const watchesBuild = (deps: ViewDeps): boolean =>
  deps.store.isBuildArmed() &&
  isWatching(
    deps.store.readSteps(),
    readInterviews(deps.store),
    deps.kind,
    deps.store.isAutoAdvance(),
  );

const lines = (...parts: readonly string[]): string =>
  parts.filter((part) => part !== '').join('\n');

export const saveStep = (
  store: Store,
  outcome: Outcome<StepRecord>,
  kind: string,
  detail: string,
): Result => {
  if (outcome.outcome === 'refused') return refusal(outcome.reason);
  store.writeStep(outcome.value);
  store.log({ subject: outcome.value.id, kind, detail });
  return ok(`${stepState(outcome.value)}.`);
};

/** Changes one step in a transaction, so no other process changes it between the read and the write. */
export const withStep = (
  store: Store,
  id: StepId,
  change: (step: StepRecord) => Result,
): Result =>
  store.transact(() => {
    const step = store.readSteps().find((candidate) => candidate.id === id);
    return step === undefined
      ? refusal(`The build plan has no ${id} step. Run /build start first.`)
      : change(step);
  });

/** Gives back each claim older than its lease. */
export const releaseStaleClaims = (
  deps: Pick<BuildDeps, 'store' | 'now'>,
): void => {
  const now = Date.parse(deps.now());
  deps.store.transact(() => {
    for (const step of deps.store.readSteps()) {
      if (step.status !== 'starting') continue;
      if (now - Date.parse(step.claimedAt) <= CLAIM_LEASE_MS) continue;
      saveStep(
        deps.store,
        releaseStep(step, step.claimId),
        'claim expired',
        step.claimId,
      );
    }
  });
};

/** Claims the runnable steps among `ready` again inside the transaction, so a step another process claimed is skipped. */
const claimSteps = (
  deps: BuildDeps,
  ready: readonly StepId[],
): readonly Claim[] =>
  deps.store.transact(() =>
    runnableSteps(deps.store.readSteps(), readInterviews(deps.store), deps.kind)
      .filter((step) => ready.includes(step.id))
      .flatMap((step) => {
        const claimId = deps.newClaimId();
        const saved = saveStep(
          deps.store,
          claimStep(step, claimId, deps.now()),
          'claimed',
          claimId,
        );
        if (saved.exitCode !== 0) return [];
        return [
          {
            step: step.id,
            claimId,
            description: STEPS[step.id].title,
            prompt: builderPrompt(step, deps.kind),
          },
        ];
      }),
  );

/** Claims every step whose dependencies are done and whose interview outputs are on origin/main. */
export const claimRunnable = async (deps: BuildDeps): Promise<Result> => {
  if (deps.store.readBuildStart() === undefined)
    return refusal('The build has not started. Run /build start first.');
  if (!deps.store.isBuildArmed())
    return refusal(
      'The build waits for the answer to the ticket offer. Run /build start to see it again.',
    );
  releaseStaleClaims(deps);
  const candidates = runnableSteps(
    deps.store.readSteps(),
    readInterviews(deps.store),
    deps.kind,
  );
  if (candidates.length === 0) return ok('No step can start yet.');
  if (!(await deps.fetchMain()))
    return refusal(
      'Each build session starts from origin/main, and fetching it failed.',
    );
  const { ready, problems } = await readySteps(
    deps,
    candidates.map((step) => step.id),
  );
  if (ready.length === 0) return unmergedRefusal(problems);
  const claims = claimSteps(deps, ready);
  return claims.length === 0
    ? ok('No step can start yet.')
    : ok('', { claims });
};

/** Answers `text`, then claims the steps that can start now. The command already applied, so a refused claim only adds its reason. */
export const withClaims = async (
  deps: BuildDeps,
  text: string,
): Promise<Result> => {
  const claimed = await claimRunnable(deps);
  return ok(lines(text, claimed.text), { claims: claimed.claims ?? [] });
};

/** Sessions spawn once the ticket offer is answered, or straight away when there is no offer to answer. */
const startedBuild = (deps: BuildDeps, message: string): Promise<Result> => {
  const isOffered =
    readInterviews(deps.store).ticketing.status === 'complete' &&
    !deps.store.isBuildArmed();
  if (isOffered) {
    return Promise.resolve(
      ok(
        `${message} Claude offers to track the steps as tickets before they start.`,
        { brief: ticketOffer(message) },
      ),
    );
  }
  deps.store.armBuild();
  return withClaims(deps, message);
};

/** Starts the plan once at least one starting step's interviews are complete and their outputs are on origin/main. */
export const startBuild = async (deps: BuildDeps): Promise<Result> => {
  if (deps.store.readBuildStart() !== undefined)
    return startedBuild(deps, 'The build has already started.');
  const gate = buildGate(readInterviews(deps.store), deps.kind);
  if (gate.outcome === 'refused') return refusal(gate.reason);
  if (!(await deps.fetchMain()))
    return refusal(
      'The build starts from origin/main, and fetching it failed.',
    );
  const { ready, problems } = await readySteps(deps, gate.value);
  if (ready.length === 0) return unmergedRefusal(problems);
  const plan = planFor(deps.kind);
  deps.store.startBuild(plan);
  deps.store.log({
    subject: 'build',
    kind: 'started',
    detail: plan.join(', '),
  });
  return startedBuild(deps, `Started the build plan: ${plan.join(', ')}.`);
};

/** Lets the started build spawn its sessions, once the ticket offer is answered. */
export const runBuild = (deps: BuildDeps): Promise<Result> | Result => {
  if (deps.store.readBuildStart() === undefined)
    return refusal('The build has not started. Run /build start first.');
  if (!deps.store.isBuildArmed()) {
    deps.store.armBuild();
    deps.store.log({ subject: 'build', kind: 'armed', detail: '' });
  }
  return withClaims(deps, 'The build runs its steps.');
};

/** Completes each step whose pull request merged and fails each one whose pull request closed, and names each change. */
const syncChanges = async (deps: BuildDeps): Promise<readonly string[]> => {
  const reviews = deps.store
    .readSteps()
    .filter((step) => step.status === 'review');
  const changes: string[] = [];
  for (const step of reviews) {
    if (step.status !== 'review') continue;
    const view = await deps.viewPullRequest(step.pullRequest);
    if (view?.state === 'merged') {
      changes.push(
        withStep(deps.store, step.id, (current) =>
          saveStep(deps.store, mergeStep(current), 'merged', step.pullRequest),
        ).text,
      );
    }
    if (view?.state === 'closed') {
      changes.push(
        withStep(deps.store, step.id, (current) =>
          saveStep(
            deps.store,
            failStep(current, `${step.pullRequest} closed without merging.`),
            'closed',
            step.pullRequest,
          ),
        ).text,
      );
    }
  }
  return changes;
};

/** What `/build` does: syncs the pull requests in review, then claims the steps that can start. */
export const continueBuild = async (deps: BuildDeps): Promise<Result> => {
  const changes = await syncChanges(deps);
  return withClaims(
    deps,
    changes.length === 0 ? 'No pull request changed.' : lines(...changes),
  );
};

/**
 * What the periodic tick does: syncs the pull requests in review and, with auto-advance on, claims the steps that can
 * start. With it off, it names the steps a merge made ready. It answers nothing when nothing changed.
 */
export const tickBuild = async (deps: BuildDeps): Promise<Result> => {
  if (!deps.store.isBuildArmed()) return ok('');
  const changes = await syncChanges(deps);
  if (deps.store.isAutoAdvance()) {
    const claimed = await claimRunnable(deps);
    return ok(lines(...changes), { claims: claimed.claims ?? [] });
  }
  const ready = runnableSteps(
    deps.store.readSteps(),
    readInterviews(deps.store),
    deps.kind,
  );
  const readiness =
    changes.length === 0 || ready.length === 0
      ? ''
      : `Ready to start: ${ready.map((step) => step.id).join(', ')}. Run /build to start them.`;
  return ok(lines(...changes, readiness));
};

export const recordTicket = (
  store: Store,
  id: StepId,
  ticket: string,
): Result =>
  withStep(store, id, (step) => {
    store.writeStep(ticketStep(step, ticket));
    store.log({ subject: id, kind: 'ticketed', detail: ticket });
    return ok(`The ${id} step tracks ${ticket}.`);
  });
