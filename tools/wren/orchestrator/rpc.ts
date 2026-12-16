// The contract between the Claude Code mod and the orchestrator CLI: one JSON request on stdin, one JSON response
// on stdout. The CLI parses the request here. The mod imports only the types, because it cannot load Zod.
import { z } from 'zod';
import type { Display } from './display.ts';
import { INTERVIEW_IDS, STEP_IDS } from './vocabulary.ts';

const interview = z.enum(INTERVIEW_IDS, {
  error:
    'Name an interview: domain, architecture, ticketing, sdlc or migration.',
});

const step = z.enum(STEP_IDS, {
  error: 'Name a step: core, shell, infra, pipelines or prepare-migration.',
});

const filled = (name: string) =>
  z
    .string({ error: `${name} is required.` })
    .refine((value) => value.trim() !== '', `${name} is required.`);

/** A pull request on GitHub or GitHub Enterprise, which `gh pr view` takes as its only argument. */
export const PULL_REQUEST_URL =
  /^https:\/\/[a-z0-9.-]+(?::\d+)?\/[\w.-]+\/[\w.-]+\/pull\/\d+$/iu;

const pullRequest = z
  .string({ error: 'The pull request URL is required.' })
  .regex(
    PULL_REQUEST_URL,
    'The pull request must be its URL, such as https://github.com/org/repo/pull/1.',
  );

const claimRef = z.object({ step, claimId: filled('The claim id') });

const report = z.discriminatedUnion(
  'outcome',
  [
    z.object({
      outcome: z.literal('shipped'),
      pullRequest,
      summary: z.string().default(''),
    }),
    z.object({ outcome: z.literal('blocked'), reason: filled('The reason') }),
  ],
  { error: 'The outcome must be "shipped" or "blocked".' },
);

const request = <Action extends string, Shape extends z.ZodRawShape>(
  action: Action,
  shape: Shape,
) => z.object({ action: z.literal(action), ...shape });

export const RPC_REQUEST_SCHEMA = z.discriminatedUnion(
  'action',
  [
    request('display', {}),
    request('interview.change', {
      change: z.enum(['start', 'resume', 'pause', 'redo'], {
        error: 'The change must be start, resume, pause or redo.',
      }),
      interview,
    }),
    request('interview.answer', {
      interview,
      question: filled('The question'),
      answer: filled('The answer'),
    }),
    request('interview.complete', { interview, cwd: filled('The directory') }),
    request('build.start', {}),
    request('build.run', {}),
    request('build.continue', {}),
    request('build.tick', {}),
    request('build.started', {
      ...claimRef.shape,
      agentId: filled('The agent id'),
    }),
    request('build.release', { claims: z.array(claimRef), reason: z.string() }),
    request('build.report', { step, report }),
    request('build.ended', { agentId: filled('The agent id') }),
    request('build.reconcile', { liveAgentIds: z.array(z.string()) }),
    request('build.merged', { step }),
    request('build.retry', { step }),
    request('build.redo', { step }),
    request('build.skip', { step, reason: filled('The reason') }),
    request('build.address', { step }),
    request('build.auto', { isOn: z.boolean() }),
    request('build.ticket', { step, ticket: filled('The ticket') }),
  ],
  { error: 'The request names no orchestrator action.' },
);

export type RpcRequest = z.input<typeof RPC_REQUEST_SCHEMA>;

export type ParsedRequest = z.output<typeof RPC_REQUEST_SCHEMA>;

export type RpcAction = RpcRequest['action'];

/** A step the CLI reserved for one session. The mod spawns it, then binds the session with the claim id. */
export type Claim = {
  readonly step: z.output<typeof step>;
  readonly claimId: string;
  readonly description: string;
  readonly prompt: string;
};

export type RpcResponse = {
  readonly isOk: boolean;
  readonly text: string;
  readonly display: Display;
  /** Whether the periodic tick has a pull request to sync or, with auto-advance on, a step to start. */
  readonly isWatching: boolean;
  readonly claims: readonly Claim[];
  readonly brief?: string;
};
