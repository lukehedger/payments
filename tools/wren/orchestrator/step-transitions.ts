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

/** Reserves a step in review for a session that addresses the feedback on its pull request. */
export const addressStep = (
  step: StepRecord,
  claimId: string,
  claimedAt: string,
): Outcome<StepRecord> =>
  step.status === 'review'
    ? applied({
        ...base(step),
        status: 'starting',
        claimId,
        claimedAt,
        prior: {
          pullRequest: step.pullRequest,
          summary: step.summary,
          state: 'open',
        },
      })
    : refuse(step, 'address review feedback');

/**
 * The state a step returns to when its session stops before it ships: review for an open pull request, with the
 * reason the session stopped when it gave one, else `otherwise`.
 */
const backFromSession = (
  step: StepRecord,
  prior: Prior | undefined,
  otherwise: StepRecord,
  note?: string,
): StepRecord =>
  prior?.state === 'open'
    ? {
        ...base(step),
        status: 'review',
        pullRequest: prior.pullRequest,
        summary: prior.summary,
        ...(note === undefined ? {} : { note }),
      }
    : otherwise;

/** Gives back a claim whose session never started, such as a denied spawn or a claim older than its lease. */
export const releaseStep = (
  step: StepRecord,
  claimId: string,
): Outcome<StepRecord> =>
  step.status === 'starting' && step.claimId === claimId
    ? applied(
        backFromSession(step, step.prior, {
          ...base(step),
          status: 'pending',
          ...withPrior(step.prior?.state === 'merged' ? step.prior : undefined),
        }),
      )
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

export const shipStep = (
  step: StepRecord,
  pullRequest: string,
  summary: string,
): Outcome<StepRecord> => {
  if (step.status !== 'running') return refuse(step, 'report a pull request');
  if (step.prior?.state === 'open' && step.prior.pullRequest !== pullRequest) {
    return {
      outcome: 'refused',
      reason: `This session revises ${step.prior.pullRequest}. Push to its branch and report that pull request.`,
    };
  }
  return applied({ ...base(step), status: 'review', pullRequest, summary });
};

/**
 * A session that stops without a pull request, or ends before it reports, fails its step. A session that revises an
 * open pull request leaves it in review instead, because the pull request still stands.
 */
export const failStep = (
  step: StepRecord,
  reason: string,
): Outcome<StepRecord> => {
  const failed: StepRecord = { ...base(step), status: 'failed', reason };
  if (step.status === 'running')
    return applied(backFromSession(step, step.prior, failed, reason));
  return step.status === 'review' ? applied(failed) : refuse(step, 'fail');
};

export const mergeStep = (step: StepRecord): Outcome<StepRecord> =>
  step.status === 'review'
    ? applied({
        ...base(step),
        status: 'complete',
        pullRequest: step.pullRequest,
        summary: step.summary,
      })
    : refuse(step, 'complete');

export const retryStep = (step: StepRecord): Outcome<StepRecord> =>
  step.status === 'failed'
    ? applied({ ...base(step), attempt: step.attempt + 1, status: 'pending' })
    : refuse(step, 'run again');

/** Runs a done step again from origin/main, with the pull request it merged as the work to refine. */
export const redoStep = (step: StepRecord): Outcome<StepRecord> => {
  if (!isDone(step)) return refuse(step, 'run again from origin/main');
  return applied({
    ...base(step),
    attempt: step.attempt + 1,
    status: 'pending',
    ...withPrior(
      step.status === 'complete'
        ? {
            pullRequest: step.pullRequest,
            summary: step.summary,
            state: 'merged',
          }
        : undefined,
    ),
  });
};

/** Marks a step a person built, so the steps that depend on it can start. */
export const skipStep = (
  step: StepRecord,
  reason: string,
): Outcome<StepRecord> =>
  step.status === 'pending' ||
  step.status === 'failed' ||
  step.status === 'review'
    ? applied({ ...base(step), status: 'skipped', reason })
    : refuse(step, 'skip');

export const ticketStep = (step: StepRecord, ticket: string): StepRecord => ({
  ...step,
  ticket,
});
