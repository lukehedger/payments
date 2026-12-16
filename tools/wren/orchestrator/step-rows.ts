// How a step record maps to its row in the store, and back.
import { z } from 'zod';
import type { Prior, StepRecord } from './build-plan.ts';
import { STEP_IDS, STEP_STATUSES } from './vocabulary.ts';

const optional = z
  .string()
  .nullable()
  .transform((value) => value ?? undefined);

export const stepRowSchema = z.object({
  id: z.enum(STEP_IDS),
  status: z.enum(STEP_STATUSES),
  attempt: z.number().int().positive(),
  agent_id: optional,
  claim_id: optional,
  claimed_at: optional,
  pull_request: optional,
  summary: optional,
  prior_state: z
    .enum(['merged', 'open'])
    .nullable()
    .transform((value) => value ?? undefined),
  reason: optional,
  ticket: optional,
});

type StepRow = z.infer<typeof stepRowSchema>;

/** The pull request a pending, starting or running step builds on, kept in the columns a review uses. */
const priorOf = (row: StepRow): { readonly prior?: Prior } =>
  row.prior_state === undefined || row.pull_request === undefined
    ? {}
    : {
        prior: {
          pullRequest: row.pull_request,
          summary: row.summary ?? '',
          state: row.prior_state,
        },
      };

export const stepFromRow = (row: StepRow): StepRecord => {
  const common = {
    id: row.id,
    attempt: row.attempt,
    ...(row.ticket === undefined ? {} : { ticket: row.ticket }),
  };
  const missing = (field: string): never => {
    throw new Error(
      `The ${row.id} step is ${row.status} but its row has no ${field}.`,
    );
  };
  switch (row.status) {
    case 'pending':
      return { ...common, status: 'pending', ...priorOf(row) };
    case 'starting':
      return {
        ...common,
        status: 'starting',
        claimId: row.claim_id ?? missing('claim_id'),
        claimedAt: row.claimed_at ?? missing('claimed_at'),
        ...priorOf(row),
      };
    case 'running':
      return {
        ...common,
        status: 'running',
        agentId: row.agent_id ?? missing('agent_id'),
        ...priorOf(row),
      };
    case 'review':
      return {
        ...common,
        status: 'review',
        pullRequest: row.pull_request ?? missing('pull_request'),
        summary: row.summary ?? '',
        ...(row.reason === undefined ? {} : { note: row.reason }),
      };
    case 'complete':
      return {
        ...common,
        status: 'complete',
        pullRequest: row.pull_request ?? missing('pull_request'),
        summary: row.summary ?? '',
      };
    case 'skipped':
    case 'failed':
      return {
        ...common,
        status: row.status,
        reason: row.reason ?? missing('reason'),
      };
    default: {
      const unhandled: never = row.status;
      throw new Error(`Unhandled step status ${String(unhandled)}`);
    }
  }
};

const pullRequestOf = (
  step: StepRecord,
): { readonly pullRequest: string; readonly summary: string } | undefined => {
  if (step.status === 'review' || step.status === 'complete') return step;
  if (
    step.status === 'pending' ||
    step.status === 'starting' ||
    step.status === 'running'
  )
    return step.prior;
  return undefined;
};

export const columnsOf = (step: StepRecord) => ({
  agentId: step.status === 'running' ? step.agentId : null,
  claimId: step.status === 'starting' ? step.claimId : null,
  claimedAt: step.status === 'starting' ? step.claimedAt : null,
  pullRequest: pullRequestOf(step)?.pullRequest ?? null,
  summary: pullRequestOf(step)?.summary ?? null,
  priorState:
    step.status === 'pending' ||
    step.status === 'starting' ||
    step.status === 'running'
      ? (step.prior?.state ?? null)
      : null,
  reason:
    step.status === 'failed' || step.status === 'skipped'
      ? step.reason
      : step.status === 'review'
        ? (step.note ?? null)
        : null,
});
