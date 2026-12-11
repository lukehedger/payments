// The build commands of the orchestrator CLI. The Claude Code mod spawns the sessions and reports back through them.
import {
  buildGate,
  failStep,
  mergeStep,
  planFor,
  requiredInterviews,
  retryStep,
  runnableSteps,
  shipStep,
  type StepRecord,
  STEPS,
  startStep,
  ticketStep,
} from './build-plan.ts';
import { builderPrompt } from './builder.ts';
import { displayOf } from './display.ts';
import {
  ok,
  readInterviews,
  type Result,
  refusal,
} from './interview-commands.ts';
import type { Outcome } from './interview.ts';
import type { Store } from './store.ts';
import type { ProjectKind, StepId } from './vocabulary.ts';

export type PullRequestState = 'open' | 'merged' | 'closed';

export type BuildDeps = {
  readonly store: Store;
  readonly kind: ProjectKind;
  /** The paths, relative to the project root, that origin/main lacks. Undefined when origin cannot be fetched. */
  readonly missingOnMain: (
    paths: readonly string[],
  ) => Promise<readonly string[] | undefined>;
  readonly pullRequestState: (
    url: string,
  ) => Promise<PullRequestState | undefined>;
};

const json = (value: unknown): Result => ok(JSON.stringify(value));

const snapshotOf = (deps: Pick<BuildDeps, 'store' | 'kind'>) => ({
  kind: deps.kind,
  interviews: readInterviews(deps.store),
  isBuildStarted: deps.store.readBuildStart() !== undefined,
  steps: deps.store.readSteps(),
});

export const showDisplay = (deps: Pick<BuildDeps, 'store' | 'kind'>): Result =>
  json(displayOf(snapshotOf(deps)));

const findStep = (store: Store, id: StepId): StepRecord | undefined =>
  store.readSteps().find((step) => step.id === id);

const saveStep = (
  store: Store,
  outcome: Outcome<StepRecord>,
  kind: string,
  detail: string,
): Result => {
  if (outcome.outcome === 'refused') return refusal(outcome.reason);
  store.writeStep(outcome.value);
  store.log({ subject: outcome.value.id, kind, detail });
  return ok(`The ${outcome.value.id} step is ${outcome.value.status}.`);
};

const withStep = (
  store: Store,
  id: StepId,
  change: (step: StepRecord) => Result,
): Result => {
  const step = findStep(store, id);
  return step === undefined
    ? refusal(`The build plan has no ${id} step. Run /build start first.`)
    : change(step);
};

/** Starts the plan once every interview is complete and its outputs are on origin/main. */
export const startBuild = async (deps: BuildDeps): Promise<Result> => {
  const interviews = readInterviews(deps.store);
  const offerTickets = interviews.ticketing.status === 'complete';
  if (deps.store.readBuildStart() !== undefined) {
    return json({
      message: 'The build has already started.',
      offerTickets: false,
    });
  }
  const gate = buildGate(interviews, deps.kind);
  if (gate.outcome === 'refused') return refusal(gate.reason);
  const paths = requiredInterviews(deps.kind).flatMap((id) =>
    deps.store.readOutputs(id).map((output) => output.path),
  );
  const missing = await deps.missingOnMain([...new Set(paths)]);
  if (missing === undefined)
    return refusal(
      'The build starts from origin/main, and fetching it failed.',
    );
  if (missing.length > 0) {
    return refusal(
      `Each build session starts from origin/main, which lacks ${missing.join(', ')}. Merge the interview outputs first.`,
    );
  }
  deps.store.startBuild(planFor(deps.kind));
  deps.store.log({
    subject: 'build',
    kind: 'started',
    detail: planFor(deps.kind).join(', '),
  });
  return json({
    message: `Started the build plan: ${planFor(deps.kind).join(', ')}.`,
    offerTickets,
  });
};

/** The steps the mod may spawn now, with the prompt for each session. */
export const listRunnable = (deps: Pick<BuildDeps, 'store' | 'kind'>): Result =>
  json(
    deps.store.readBuildStart() === undefined
      ? []
      : runnableSteps(deps.store.readSteps(), deps.kind).map((step) => ({
          step: step.id,
          description: STEPS[step.id].title,
          prompt: builderPrompt(step, deps.kind),
        })),
  );

export const markStarted = (
  store: Store,
  id: StepId,
  agentId: string,
): Result =>
  withStep(store, id, (step) =>
    saveStep(store, startStep(step, agentId), 'session started', agentId),
  );

export type Report =
  | {
      readonly outcome: 'shipped';
      readonly pullRequest: string;
      readonly summary: string;
    }
  | { readonly outcome: 'blocked'; readonly reason: string };

export const recordReport = (
  store: Store,
  id: StepId,
  report: Report,
): Result =>
  withStep(store, id, (step) =>
    report.outcome === 'shipped'
      ? saveStep(
          store,
          shipStep(step, report.pullRequest, report.summary),
          'shipped',
          report.pullRequest,
        )
      : saveStep(
          store,
          failStep(step, report.reason),
          'blocked',
          report.reason,
        ),
  );

/** A session that ends while its step still runs never reported, so the step fails. */
export const recordSessionEnd = (store: Store, agentId: string): Result => {
  const step = store
    .readSteps()
    .find(
      (candidate) =>
        candidate.status === 'running' && candidate.agentId === agentId,
    );
  if (step === undefined) return ok('No running step belongs to that session.');
  return saveStep(
    store,
    failStep(step, 'The session ended without a report.'),
    'session ended',
    agentId,
  );
};

/** Fails each running step whose session is gone, such as after Claude Code restarts. */
export const reconcile = (
  store: Store,
  liveAgentIds: readonly string[],
): Result => {
  const lost = store
    .readSteps()
    .filter(
      (step) =>
        step.status === 'running' && !liveAgentIds.includes(step.agentId),
    );
  for (const step of lost) {
    saveStep(
      store,
      failStep(step, `Its session is gone. Run /build retry ${step.id}.`),
      'session lost',
      '',
    );
  }
  return ok(
    lost.length === 0
      ? 'Every running step has its session.'
      : `Lost the sessions of ${lost.map((step) => step.id).join(', ')}.`,
  );
};

/** Completes each step whose pull request merged and fails each one whose pull request closed. */
export const syncReviews = async (deps: BuildDeps): Promise<Result> => {
  const reviews = deps.store
    .readSteps()
    .filter((step) => step.status === 'review');
  const lines: string[] = [];
  for (const step of reviews) {
    if (step.status !== 'review') continue;
    const state = await deps.pullRequestState(step.pullRequest);
    if (state === 'merged')
      lines.push(
        saveStep(deps.store, mergeStep(step), 'merged', step.pullRequest).text,
      );
    if (state === 'closed') {
      lines.push(
        saveStep(
          deps.store,
          failStep(step, `${step.pullRequest} closed without merging.`),
          'closed',
          step.pullRequest,
        ).text,
      );
    }
  }
  return ok(lines.length === 0 ? 'No pull request changed.' : lines.join('\n'));
};

export const confirmMerge = (store: Store, id: StepId): Result =>
  withStep(store, id, (step) =>
    saveStep(store, mergeStep(step), 'merged', 'confirmed by the user'),
  );

export const retry = (store: Store, id: StepId): Result =>
  withStep(store, id, (step) =>
    saveStep(store, retryStep(step), 'retried', `attempt ${step.attempt + 1}`),
  );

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
