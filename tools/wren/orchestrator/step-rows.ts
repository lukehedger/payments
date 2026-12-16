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
  commit_sha: optional,
  summary: optional,
  reason: optional,
  ticket: optional,
});

type StepRow = z.infer<typeof stepRowSchema>;

/** The commit a pending, starting or running step refines, kept in the columns a complete step uses. */
const priorOf = (row: StepRow): { readonly prior?: Prior } =>
  row.commit_sha === undefined
    ? {}
    : { prior: { commit: row.commit_sha, summary: row.summary ?? '' } };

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
    case 'complete':
      return {
        ...common,
        status: 'complete',
        commit: row.commit_sha ?? missing('commit_sha'),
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

const commitOf = (step: StepRecord): Prior | undefined => {
  if (step.status === 'complete') return step;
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
  commit: commitOf(step)?.commit ?? null,
  summary: commitOf(step)?.summary ?? null,
  reason:
    step.status === 'failed' || step.status === 'skipped' ? step.reason : null,
});
