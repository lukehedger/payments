// What an orchestrator command answers. The CLI wraps it in the response the Claude Code mod reads.
import type { Claim } from './rpc.ts';

export type Result = {
  readonly exitCode: 0 | 1;
  readonly text: string;
  /** The prompt the mod hands to the model once the command answers, such as an interview brief. */
  readonly brief?: string;
  /** The steps this command claimed, for the mod to spawn a session for each. */
  readonly claims?: readonly Claim[];
};

export const ok = (
  text: string,
  extra: Pick<Result, 'brief' | 'claims'> = {},
): Result => ({ exitCode: 0, text, ...extra });

export const refusal = (text: string): Result => ({ exitCode: 1, text });
