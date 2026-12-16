// The shape of an interview script. It imports no Node module, because the Claude Code mod imports it.
import type { InterviewId, ProjectKind } from './vocabulary.ts';

/** Asks a question only when an earlier answer is one of the listed choices, or only for one kind of project. */
export type Gate =
  | {
      readonly question: string;
      readonly isOneOf: readonly [string, ...string[]];
    }
  | { readonly projectKind: ProjectKind };

export type Question = {
  /** Stable within a script version. An answer is recorded against it. */
  readonly id: string;
  readonly prompt: string;
  /** What a complete answer holds, for the agent that asks. */
  readonly guidance?: string;
  /** The answer must be one of these. */
  readonly choices?: readonly [string, ...string[]];
  /** The choice the agent recommends. */
  readonly recommended?: string;
  readonly when?: Gate;
};

export type Section = {
  readonly title: string;
  readonly questions: readonly [Question, ...Question[]];
};

export type Output = {
  /** Relative to the project root. */
  readonly path: string;
  /** The file the agent starts from, relative to the project root. */
  readonly template: string;
  readonly instructions: string;
  /** Text that must be gone from the written file before the interview completes. */
  readonly placeholders: readonly string[];
};

export type InterviewScript = {
  readonly id: InterviewId;
  /** Raise it when a question changes, so a recorded answer is never read against another question. */
  readonly version: number;
  readonly title: string;
  readonly purpose: string;
  /** The kinds of project that need this interview before the build. */
  readonly requiredFor: readonly ProjectKind[];
  readonly sections: readonly [Section, ...Section[]];
  readonly outputs: readonly [Output, ...Output[]];
};
