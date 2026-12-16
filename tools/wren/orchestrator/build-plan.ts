import {
  type InterviewRecord,
  isRequired,
  type Outcome,
  staleScript,
} from './interview.ts';
// The build plan: its steps, their order and the gate before it. It imports no Node module, because the Claude Code mod imports it.
import { INTERVIEWS } from './interviews/index.ts';
import {
  INTERVIEW_IDS,
  type InterviewId,
  type ProjectKind,
  STEP_IDS,
  type StepId,
  type StepStatus,
} from './vocabulary.ts';

export type StepDefinition = {
  readonly title: string;
  readonly requiredFor: readonly ProjectKind[];
  /** The steps whose pull requests must merge first, because each session starts from origin/main. */
  readonly dependsOn: (kind: ProjectKind) => readonly StepId[];
  /** The interviews whose outputs this step reads. */
  readonly interviews: (kind: ProjectKind) => readonly InterviewId[];
};

export const STEPS: Readonly<Record<StepId, StepDefinition>> = {
  core: {
    title: 'Build core',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: () => [],
    interviews: () => ['domain', 'architecture'],
  },
  // A migration's shell routes traffic, so the behaviours it must keep are pinned first.
  shell: {
    title: 'Build shell',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: (kind) =>
      kind === 'migration' ? ['core', 'prepare-migration'] : ['core'],
    interviews: (kind) =>
      kind === 'migration'
        ? ['domain', 'architecture', 'migration']
        : ['domain', 'architecture'],
  },
  infra: {
    title: 'Build infra',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: () => ['shell'],
    interviews: () => ['architecture'],
  },
  // A deployment pipeline deploys the stack, so it waits for the stack.
  pipelines: {
    title: 'Build pipelines',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: () => ['infra'],
    interviews: () => ['sdlc'],
  },
  'prepare-migration': {
    title: 'Prepare migration',
    requiredFor: ['migration'],
    dependsOn: () => [],
    interviews: () => ['migration'],
  },
};

/**
 * A pull request a step builds on. A redo refines one that `merged`. A session that addresses review feedback
 * revises one that is `open`, and pushes to its branch.
 */
export type Prior = {
  readonly pullRequest: string;
  readonly summary: string;
  readonly state: 'merged' | 'open';
};

export type StepRecord = {
  readonly id: StepId;
  readonly attempt: number;
  readonly ticket?: string;
} & (
  | { readonly status: 'pending'; readonly prior?: Prior }
  | {
      readonly status: 'starting';
      /** Names the one spawn that may bind a session to the step. */
      readonly claimId: string;
      readonly claimedAt: string;
      readonly prior?: Prior;
    }
  | {
      readonly status: 'running';
      readonly agentId: string;
      readonly prior?: Prior;
    }
  | {
      readonly status: 'review';
      readonly pullRequest: string;
      readonly summary: string;
      /** Why the last session that addressed the review stopped without a push, so the pane can show it. */
      readonly note?: string;
    }
  | {
      readonly status: 'complete';
      readonly pullRequest: string;
      readonly summary: string;
    }
  | { readonly status: 'skipped'; readonly reason: string }
  | { readonly status: 'failed'; readonly reason: string }
);

const STATUS_PHRASES: Readonly<Record<StepStatus, string>> = {
  pending: 'is pending',
  starting: 'is starting',
  running: 'is running',
  review: 'is in review',
  complete: 'is complete',
  skipped: 'was skipped',
  failed: 'failed',
};

/** A step's status as a sentence without its full stop, such as "The core step is in review". */
export const stepState = (step: Pick<StepRecord, 'id' | 'status'>): string =>
  `The ${step.id} step ${STATUS_PHRASES[step.status]}`;

/** A step that a later step may build on: its pull request merged, or a person built it. */
export const isDone = (step: StepRecord): boolean =>
  step.status === 'complete' || step.status === 'skipped';

export const planFor = (kind: ProjectKind): readonly StepId[] =>
  STEP_IDS.filter((id) => STEPS[id].requiredFor.includes(kind));

export const requiredInterviews = (kind: ProjectKind): readonly InterviewId[] =>
  INTERVIEW_IDS.filter((id) => isRequired(INTERVIEWS[id], kind));

/** Refuses a step until every interview it reads is complete and current. */
export const stepGate = (
  id: StepId,
  interviews: Readonly<Record<InterviewId, InterviewRecord>>,
  kind: ProjectKind,
): Outcome<StepId> => {
  const needed = STEPS[id].interviews(kind);
  const waiting = needed.filter(
    (interview) => interviews[interview].status !== 'complete',
  );
  if (waiting.length > 0) {
    return {
      outcome: 'refused',
      reason: `The ${id} step waits for ${waiting.join(', ')}.`,
    };
  }
  const stale = needed.flatMap(
    (interview) =>
      staleScript(INTERVIEWS[interview], interviews[interview]) ?? [],
  );
  if (stale.length > 0) return { outcome: 'refused', reason: stale.join(' ') };
  return { outcome: 'applied', value: id };
};

const startingSteps = (kind: ProjectKind): readonly StepId[] =>
  planFor(kind).filter((id) => STEPS[id].dependsOn(kind).length === 0);

/** Refuses the build until at least one starting step has every interview it needs complete. */
export const buildGate = (
  interviews: Readonly<Record<InterviewId, InterviewRecord>>,
  kind: ProjectKind,
): Outcome<readonly StepId[]> => {
  const outcomes = startingSteps(kind).map((id) =>
    stepGate(id, interviews, kind),
  );
  const ready = outcomes.flatMap((outcome) =>
    outcome.outcome === 'applied' ? [outcome.value] : [],
  );
  if (ready.length > 0) return { outcome: 'applied', value: ready };
  const reasons = outcomes.flatMap((outcome) =>
    outcome.outcome === 'refused' ? [outcome.reason] : [],
  );
  return {
    outcome: 'refused',
    reason: `No build step can start yet. ${reasons.join(' ')}`,
  };
};

/** The pending steps whose step dependencies and required interviews are all complete. */
export const runnableSteps = (
  steps: readonly StepRecord[],
  interviews: Readonly<Record<InterviewId, InterviewRecord>>,
  kind: ProjectKind,
): readonly StepRecord[] => {
  const done = new Set(steps.filter(isDone).map((step) => step.id));
  return steps.filter(
    (step) =>
      step.status === 'pending' &&
      STEPS[step.id]
        .dependsOn(kind)
        .every((dependency) => done.has(dependency)) &&
      stepGate(step.id, interviews, kind).outcome === 'applied',
  );
};

/** The steps that depend on `id`, directly or through another step. */
export const downstreamOf = (
  id: StepId,
  kind: ProjectKind,
): readonly StepId[] => {
  const direct = planFor(kind).filter((other) =>
    STEPS[other].dependsOn(kind).includes(id),
  );
  return [
    ...new Set(
      direct.flatMap((other) => [other, ...downstreamOf(other, kind)]),
    ),
  ];
};

/**
 * Whether the periodic tick has work: a pull request in review to sync, or, with auto-advance on, a step that can
 * start. A tick with no work runs no process.
 */
export const isWatching = (
  steps: readonly StepRecord[],
  interviews: Readonly<Record<InterviewId, InterviewRecord>>,
  kind: ProjectKind,
  isAutoAdvance: boolean,
): boolean =>
  steps.some((step) => step.status === 'review') ||
  (isAutoAdvance && runnableSteps(steps, interviews, kind).length > 0);
