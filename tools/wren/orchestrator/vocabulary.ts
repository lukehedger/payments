// The names the orchestrator records. It imports no Node module, because the Claude Code mod imports it.

export const INTERVIEW_IDS = [
  'domain',
  'architecture',
  'ticketing',
  'sdlc',
  'migration',
] as const;

export type InterviewId = (typeof INTERVIEW_IDS)[number];

export const INTERVIEW_STATUSES = [
  'not-started',
  'in-progress',
  'paused',
  'complete',
] as const;

export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

export const STEP_IDS = [
  'core',
  'shell',
  'infra',
  'pipelines',
  'prepare-migration',
] as const;

export type StepId = (typeof STEP_IDS)[number];

/**
 * A step waits in `pending`, is claimed for one session in `starting`, runs as a wren session in `running`,
 * waits for its pull request to merge in `review` and ends in `complete`, or in `skipped` when a person built it.
 * A `failed` step runs again on a retry.
 */
export const STEP_STATUSES = [
  'pending',
  'starting',
  'running',
  'review',
  'complete',
  'skipped',
  'failed',
] as const;

export type StepStatus = (typeof STEP_STATUSES)[number];

export type ProjectKind = 'greenfield' | 'migration';

export type StateMode = 'event-sourcing' | 'crud';

export const parseInterviewId = (value: string): InterviewId | undefined =>
  INTERVIEW_IDS.find((id) => id === value);

export const parseStepId = (value: string): StepId | undefined =>
  STEP_IDS.find((id) => id === value);
