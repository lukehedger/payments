import { type InterviewRecord, isRequired, type Outcome } from './interview.ts';
// The build plan: its steps, their order and the gate before it. It imports no Node module, because the Claude Code mod imports it.
import { INTERVIEWS } from './interviews/index.ts';
import {
  INTERVIEW_IDS,
  type InterviewId,
  type ProjectKind,
  STEP_IDS,
  type StepId,
} from './vocabulary.ts';

export type StepDefinition = {
  readonly title: string;
  readonly requiredFor: readonly ProjectKind[];
  /** The steps whose pull requests must merge first, because each session starts from origin/main. */
  readonly dependsOn: (kind: ProjectKind) => readonly StepId[];
};

export const STEPS: Readonly<Record<StepId, StepDefinition>> = {
  core: {
    title: 'Build core',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: () => [],
  },
  // A migration's shell routes traffic, so the behaviours it must keep are pinned first.
  shell: {
    title: 'Build shell',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: (kind) =>
      kind === 'migration' ? ['core', 'prepare-migration'] : ['core'],
  },
  infra: {
    title: 'Build infra',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: () => ['shell'],
  },
  // A deployment pipeline deploys the stack, so it waits for the stack.
  pipelines: {
    title: 'Build pipelines',
    requiredFor: ['greenfield', 'migration'],
    dependsOn: () => ['infra'],
  },
  'prepare-migration': {
    title: 'Prepare migration',
    requiredFor: ['migration'],
    dependsOn: () => [],
  },
};

export type StepRecord = {
  readonly id: StepId;
  readonly attempt: number;
  readonly ticket?: string;
} & (
  | { readonly status: 'pending' }
  | { readonly status: 'running'; readonly agentId: string }
  | {
      readonly status: 'review';
      readonly pullRequest: string;
      readonly summary: string;
    }
  | {
      readonly status: 'complete';
      readonly pullRequest: string;
      readonly summary: string;
    }
  | { readonly status: 'failed'; readonly reason: string }
);

export const planFor = (kind: ProjectKind): readonly StepId[] =>
  STEP_IDS.filter((id) => STEPS[id].requiredFor.includes(kind));

export const requiredInterviews = (kind: ProjectKind): readonly InterviewId[] =>
  INTERVIEW_IDS.filter((id) => isRequired(INTERVIEWS[id], kind));

/** Refuses the build until every interview the project needs is complete. */
export const buildGate = (
  interviews: Readonly<Record<InterviewId, InterviewRecord>>,
  kind: ProjectKind,
): Outcome<readonly StepId[]> => {
  const waiting = requiredInterviews(kind).filter(
    (id) => interviews[id].status !== 'complete',
  );
  if (waiting.length > 0) {
    return {
      outcome: 'refused',
      reason: `The build starts once every interview is complete. Still to complete: ${waiting.join(', ')}.`,
    };
  }
  return { outcome: 'applied', value: planFor(kind) };
};

/** The pending steps whose dependencies are all complete. */
export const runnableSteps = (
  steps: readonly StepRecord[],
  kind: ProjectKind,
): readonly StepRecord[] => {
  const complete = new Set(
    steps.filter((step) => step.status === 'complete').map((step) => step.id),
  );
  return steps.filter(
    (step) =>
      step.status === 'pending' &&
      STEPS[step.id]
        .dependsOn(kind)
        .every((dependency) => complete.has(dependency)),
  );
};

const refuse = (step: StepRecord, action: string): Outcome<StepRecord> => ({
  outcome: 'refused',
  reason: `The ${step.id} step is ${step.status}, so it cannot ${action}.`,
});

const base = (
  step: StepRecord,
): Pick<StepRecord, 'id' | 'attempt' | 'ticket'> => ({
  id: step.id,
  attempt: step.attempt,
  ...(step.ticket === undefined ? {} : { ticket: step.ticket }),
});

export const startStep = (
  step: StepRecord,
  agentId: string,
): Outcome<StepRecord> =>
  step.status === 'pending'
    ? {
        outcome: 'applied',
        value: { ...base(step), status: 'running', agentId },
      }
    : refuse(step, 'start');

export const shipStep = (
  step: StepRecord,
  pullRequest: string,
  summary: string,
): Outcome<StepRecord> =>
  step.status === 'running'
    ? {
        outcome: 'applied',
        value: { ...base(step), status: 'review', pullRequest, summary },
      }
    : refuse(step, 'report a pull request');

/** A session that stops without a pull request, or ends before it reports, fails its step. */
export const failStep = (
  step: StepRecord,
  reason: string,
): Outcome<StepRecord> =>
  step.status === 'running' || step.status === 'review'
    ? { outcome: 'applied', value: { ...base(step), status: 'failed', reason } }
    : refuse(step, 'fail');

export const mergeStep = (step: StepRecord): Outcome<StepRecord> =>
  step.status === 'review'
    ? {
        outcome: 'applied',
        value: {
          ...base(step),
          status: 'complete',
          pullRequest: step.pullRequest,
          summary: step.summary,
        },
      }
    : refuse(step, 'complete');

export const retryStep = (step: StepRecord): Outcome<StepRecord> =>
  step.status === 'failed'
    ? {
        outcome: 'applied',
        value: { ...base(step), attempt: step.attempt + 1, status: 'pending' },
      }
    : refuse(step, 'run again');

export const ticketStep = (step: StepRecord, ticket: string): StepRecord => ({
  ...step,
  ticket,
});
