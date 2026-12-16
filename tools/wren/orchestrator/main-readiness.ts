// Whether origin/main holds what a build step reads: its interviews' outputs as they were written and the resolved state mode.
import { createHash } from 'node:crypto';
import { STEPS } from './build-plan.ts';
import { INTERVIEWS } from './interviews/index.ts';
import { refusal, type Result } from './result.ts';
import type { Store } from './store.ts';
import type { InterviewId, ProjectKind, StepId } from './vocabulary.ts';

export type MainDeps = {
  readonly store: Store;
  readonly kind: ProjectKind;
  /** Fetches origin/main, and answers false when the fetch fails. */
  readonly fetchMain: () => Promise<boolean>;
  /** A path's text on origin/main, relative to the project root. */
  readonly readMain: (path: string) => Promise<string | undefined>;
  /** The files on origin/main that still hold a state-mode block. */
  readonly stateBlocksOnMain: () => Promise<readonly string[]>;
};

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

/** What keeps one interview's outputs on origin/main from being the ones it wrote. */
const outputProblems = async (
  deps: MainDeps,
  id: InterviewId,
): Promise<readonly string[]> => {
  const recorded = deps.store.readOutputs(id);
  const problems = await Promise.all(
    INTERVIEWS[id].outputs.map(async (output) => {
      const text = await deps.readMain(output.path);
      if (text === undefined) return [`${output.path} is missing.`];
      const left = output.placeholders.filter((placeholder) =>
        text.includes(placeholder),
      );
      if (left.length > 0)
        return [`${output.path} still holds ${left.join(', ')}.`];
      // A later commit may change an output, so only the version it replaced shows it never reached main.
      const written = recorded.find((row) => row.path === output.path);
      const isBeforeInterview =
        written?.baseSha256 !== undefined &&
        written.baseSha256 !== written.sha256 &&
        sha256(text) === written.baseSha256;
      return isBeforeInterview
        ? [
            `${output.path} is still the version from before the ${id} interview.`,
          ]
        : [];
    }),
  );
  return problems.flat();
};

/** What keeps origin/main from holding the outputs and resolved state mode one step reads. */
export const stepMainProblems = async (
  deps: MainDeps,
  id: StepId,
): Promise<readonly string[]> => {
  const needed = STEPS[id].interviews(deps.kind);
  const outputs = await Promise.all(
    needed.map((interview) => outputProblems(deps, interview)),
  );
  const blocks = needed.includes('architecture')
    ? await deps.stateBlocksOnMain()
    : [];
  return [
    ...outputs.flat(),
    ...(blocks.length === 0
      ? []
      : [`${blocks.join(', ')} still hold state-mode blocks.`]),
  ];
};

/** The steps among `ids` that origin/main is ready for, and what holds back the others. */
export const readySteps = async (
  deps: MainDeps,
  ids: readonly StepId[],
): Promise<{
  readonly ready: readonly StepId[];
  readonly problems: readonly string[];
}> => {
  const checked = await Promise.all(
    ids.map(async (id) => ({ id, problems: await stepMainProblems(deps, id) })),
  );
  return {
    ready: checked
      .filter((entry) => entry.problems.length === 0)
      .map((entry) => entry.id),
    problems: checked.flatMap((entry) => entry.problems),
  };
};

export const notOnMainRefusal = (problems: readonly string[]): Result =>
  refusal(
    [
      'Each build session starts from origin/main, which is not ready. Push the interview outputs to main first.',
      ...[...new Set(problems)].map((problem) => `- ${problem}`),
    ].join('\n'),
  );
