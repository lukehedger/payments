// How a build step moves between statuses. Each transition refuses a step in a status it cannot leave that way.
// It imports no Node module, because the Claude Code mod imports it.
import {
  isDone,
  type Prior,
  type StepRecord,
  stepState,
} from './build-plan.ts';
import type { Outcome } from './interview.ts';

const refuse = (step: StepRecord, action: string): Outcome<StepRecord> => ({
  outcome: 'refused',
  reason: `${stepState(step)}, so it cannot ${action}.`,
});

const base = (
  step: StepRecord,
): Pick<StepRecord, 'id' | 'attempt' | 'ticket'> => ({
  id: step.id,
  attempt: step.attempt,
  ...(step.ticket === undefined ? {} : { ticket: step.ticket }),
});

const applied = (value: StepRecord): Outcome<StepRecord> => ({
  outcome: 'applied',
  value,
});

const withPrior = (prior: Prior | undefined) =>
  prior === undefined ? {} : { prior };

/** Reserves a pending step for one spawn, so a second session or process cannot start it too. */
export const claimStep = (
  step: StepRecord,
  claimId: string,
  claimedAt: string,
): Outcome<StepRecord> =>
  step.status === 'pending'
    ? applied({
        ...base(step),
        status: 'starting',
        claimId,
        claimedAt,
        ...withPrior(step.prior),
      })
    : refuse(step, 'start');

/** Gives back a claim whose session never started, such as a denied spawn or a claim older than its lease. */
export const releaseStep = (
  step: StepRecord,
  claimId: string,
): Outcome<StepRecord> =>
  step.status === 'starting' && step.claimId === claimId
    ? applied({ ...base(step), status: 'pending', ...withPrior(step.prior) })
    : refuse(step, 'release that claim');

export const startStep = (
  step: StepRecord,
  claimId: string,
  agentId: string,
): Outcome<StepRecord> =>
  step.status === 'starting' && step.claimId === claimId
    ? applied({
        ...base(step),
        status: 'running',
        agentId,
        ...withPrior(step.prior),
      })
    : step.status === 'starting'
      ? {
          outcome: 'refused',
          reason: `The ${step.id} step is claimed by another spawn.`,
        }
      : refuse(step, 'start');

/** Completes a running step once its session has pushed its commit to origin/main. */
export const shipStep = (
  step: StepRecord,
  commit: string,
  summary: string,
): Outcome<StepRecord> =>
  step.status === 'running'
    ? applied({ ...base(step), status: 'complete', commit, summary })
    : refuse(step, 'report a commit');

/** A session that stops without a commit on origin/main, or ends before it reports, fails its step. */
export const failStep = (
  step: StepRecord,
  reason: string,
): Outcome<StepRecord> =>
  step.status === 'running'
    ? applied({ ...base(step), status: 'failed', reason })
    : refuse(step, 'fail');

export const retryStep = (step: StepRecord): Outcome<StepRecord> =>
  step.status === 'failed'
    ? applied({ ...base(step), attempt: step.attempt + 1, status: 'pending' })
    : refuse(step, 'run again');

/** Runs a done step again from origin/main, with the commit it pushed as the work to refine. */
export const redoStep = (step: StepRecord): Outcome<StepRecord> => {
  if (!isDone(step)) return refuse(step, 'run again from origin/main');
  return applied({
    ...base(step),
    attempt: step.attempt + 1,
    status: 'pending',
    ...withPrior(
      step.status === 'complete'
        ? { commit: step.commit, summary: step.summary }
        : undefined,
    ),
  });
};

/** Marks a step a person built, so the steps that depend on it can start. */
export const skipStep = (
  step: StepRecord,
  reason: string,
): Outcome<StepRecord> =>
  step.status === 'pending' || step.status === 'failed'
    ? applied({ ...base(step), status: 'skipped', reason })
    : refuse(step, 'skip');

export const ticketStep = (step: StepRecord, ticket: string): StepRecord => ({
  ...step,
  ticket,
});
