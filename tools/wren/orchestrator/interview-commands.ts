// The interview commands of the orchestrator CLI. Each one reads the store, applies a transition and writes it back.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  type Decision,
  interviewBrief,
  outputsText,
  questionText,
} from './brief.ts';
import { buildGate } from './build-plan.ts';
import {
  answerQuestion,
  completeInterview,
  type InterviewRecord,
  nextQuestion,
  type Outcome,
  pauseInterview,
  redoInterview,
  resumeInterview,
  startInterview,
} from './interview.ts';
import { INTERVIEWS } from './interviews/index.ts';
import type { Applied } from './state-mode.ts';
import type { Output, Store } from './store.ts';
import {
  INTERVIEW_IDS,
  type InterviewId,
  type ProjectKind,
  type StateMode,
} from './vocabulary.ts';

export type InterviewDeps = {
  readonly store: Store;
  readonly kind: ProjectKind;
  readonly projectRootOf: (cwd: string) => string;
  readonly readFile: (path: string) => Promise<string | undefined>;
  readonly applyStateMode: (root: string, mode: StateMode) => Promise<Applied>;
  readonly runScript: (root: string, script: CheckScript) => Promise<ScriptRun>;
};

/** The root package scripts that prove a state mode applied cleanly. Neither reads DOMAIN.md, so neither waits for the core. */
export type CheckScript = 'lint' | 'types';

export type ScriptRun = { readonly exitCode: number; readonly output: string };

export type Result = { readonly exitCode: 0 | 1; readonly text: string };

export const ok = (text: string): Result => ({ exitCode: 0, text });

export const refusal = (text: string): Result => ({ exitCode: 1, text });

export const readInterviews = (
  store: Store,
): Readonly<Record<InterviewId, InterviewRecord>> => ({
  domain: store.readInterview('domain'),
  architecture: store.readInterview('architecture'),
  ticketing: store.readInterview('ticketing'),
  sdlc: store.readInterview('sdlc'),
  migration: store.readInterview('migration'),
});

/** The answers to choice questions of the other complete interviews, such as the state mode. */
const decisionsFor = (store: Store, id: InterviewId): readonly Decision[] =>
  INTERVIEW_IDS.filter((other) => other !== id).flatMap((other) => {
    const record = store.readInterview(other);
    if (record.status !== 'complete') return [];
    return INTERVIEWS[other].sections
      .flatMap((section) => section.questions)
      .flatMap((question) => {
        const answer = record.answers[question.id];
        return question.choices === undefined || answer === undefined
          ? []
          : [{ interview: other, question: question.id, answer }];
      });
  });

const save = (
  deps: InterviewDeps,
  outcome: Outcome<InterviewRecord>,
  kind: string,
): Result | InterviewRecord => {
  if (outcome.outcome === 'refused') return refusal(outcome.reason);
  deps.store.writeInterview(outcome.value);
  deps.store.log({
    subject: outcome.value.id,
    kind,
    detail: `attempt ${outcome.value.attempt}`,
  });
  return outcome.value;
};

const briefed = (
  deps: InterviewDeps,
  saved: Result | InterviewRecord,
): Result =>
  'exitCode' in saved
    ? saved
    : ok(interviewBrief(saved, deps.kind, decisionsFor(deps.store, saved.id)));

export type InterviewAction = 'start' | 'resume' | 'pause' | 'redo';

export const changeInterview = (
  deps: InterviewDeps,
  action: InterviewAction,
  id: InterviewId,
): Result => {
  const script = INTERVIEWS[id];
  const record = deps.store.readInterview(id);
  switch (action) {
    case 'start':
      return briefed(deps, save(deps, startInterview(record), 'started'));
    case 'resume':
      return briefed(
        deps,
        save(deps, resumeInterview(script, record), 'resumed'),
      );
    case 'redo':
      return briefed(
        deps,
        save(deps, redoInterview(script, record), 'restarted'),
      );
    case 'pause': {
      const saved = save(deps, pauseInterview(record), 'paused');
      return 'exitCode' in saved
        ? saved
        : ok(
            `Paused the ${id} interview. Resume it with /interview resume ${id}.`,
          );
    }
    default: {
      const unhandled: never = action;
      throw new Error(`Unhandled interview action ${String(unhandled)}`);
    }
  }
};

export const recordAnswer = (
  deps: InterviewDeps,
  id: InterviewId,
  question: string,
  answer: string,
): Result => {
  const script = INTERVIEWS[id];
  const outcome = answerQuestion(
    script,
    deps.store.readInterview(id),
    deps.kind,
    question,
    answer,
  );
  if (outcome.outcome === 'refused') return refusal(outcome.reason);
  deps.store.writeInterview(outcome.value);
  deps.store.log({
    subject: id,
    kind: 'answered',
    detail: `${question}: ${answer.trim()}`,
  });
  const next = nextQuestion(script, outcome.value.answers, deps.kind);
  return ok(
    `Recorded ${id}/${question}.\n\n${next === undefined ? outputsText(id) : questionText(id, next)}`,
  );
};

const parseStateMode = (answer: string | undefined): StateMode | undefined =>
  answer === 'event-sourcing' || answer === 'crud' ? answer : undefined;

const OUTPUT_LINES = 40;

const tail = (output: string): string =>
  output.trim().split('\n').slice(-OUTPUT_LINES).join('\n');

/** The first check script that fails, with its output. */
const failedCheck = async (
  deps: InterviewDeps,
  root: string,
  scripts: readonly CheckScript[],
): Promise<
  { readonly script: CheckScript; readonly output: string } | undefined
> => {
  for (const script of scripts) {
    const result = await deps.runScript(root, script);
    if (result.exitCode !== 0) return { script, output: tail(result.output) };
  }
  return undefined;
};

/**
 * Applies the chosen state mode between two checks. Lint first, so a marker the formatter moved stops the mode
 * before it keeps or deletes the wrong lines. Lint and types after, so stray code from either mode fails here.
 */
const applyChosenMode = async (
  deps: InterviewDeps,
  record: InterviewRecord,
  root: string,
): Promise<Result | string> => {
  if (record.id !== 'architecture') return '';
  const mode = parseStateMode(record.answers['state-mode']);
  if (mode === undefined) return '';
  const before = await failedCheck(deps, root, ['lint']);
  if (before !== undefined) {
    return refusal(
      `Applied no state mode: \`bun ${before.script}\` fails in ${root}. Applying a mode with a misplaced conditional marker keeps or deletes the wrong code. Fix what it reports, then complete the interview again.\n\n${before.output}`,
    );
  }
  const applied = await deps.applyStateMode(root, mode);
  const after = await failedCheck(deps, root, ['lint', 'types']);
  if (after !== undefined) {
    return refusal(
      `Applied the ${mode} state mode, but \`bun ${after.script}\` now fails in ${root}. The interview stays in progress. Fix what it reports, then complete the interview again.\n\n${after.output}`,
    );
  }
  const touched = [
    ...applied.changed,
    ...applied.removed.map((path) => `${path} (removed)`),
  ];
  return touched.length === 0
    ? `\n\nThe checkout already holds only ${mode} code.`
    : `\n\nApplied the ${mode} state mode to ${touched.join(', ')}.`;
};

const checkOutputs = async (
  deps: InterviewDeps,
  id: InterviewId,
  root: string,
): Promise<Result | readonly Output[]> => {
  const problems: string[] = [];
  const outputs: Output[] = [];
  for (const output of INTERVIEWS[id].outputs) {
    const text = await deps.readFile(join(root, output.path));
    if (text === undefined) {
      problems.push(`${output.path} does not exist in ${root}.`);
      continue;
    }
    const left = output.placeholders.filter((placeholder) =>
      text.includes(placeholder),
    );
    if (left.length > 0) {
      problems.push(`${output.path} still holds ${left.join(', ')}.`);
      continue;
    }
    outputs.push({
      path: output.path,
      sha256: createHash('sha256').update(text).digest('hex'),
    });
  }
  return problems.length > 0
    ? refusal(['The interview is not complete:', ...problems].join('\n'))
    : outputs;
};

/** Completes an interview once its outputs exist in the caller's checkout without a placeholder. */
export const finishInterview = async (
  deps: InterviewDeps,
  id: InterviewId,
  cwd: string,
): Promise<Result> => {
  const record = deps.store.readInterview(id);
  const outcome = completeInterview(INTERVIEWS[id], record, deps.kind);
  if (outcome.outcome === 'refused') return refusal(outcome.reason);
  const root = deps.projectRootOf(cwd);
  const written = await checkOutputs(deps, id, root);
  if ('exitCode' in written) return written;
  // The state mode can change an output, so the recorded hashes come after it.
  const note = await applyChosenMode(deps, record, root);
  if (typeof note !== 'string') return note;
  const outputs = await checkOutputs(deps, id, root);
  if ('exitCode' in outputs) return outputs;
  deps.store.writeInterview(outcome.value);
  deps.store.writeOutputs(id, record.attempt, outputs);
  deps.store.log({
    subject: id,
    kind: 'completed',
    detail: outputs.map((output) => output.path).join(', '),
  });
  const gate = buildGate(readInterviews(deps.store), deps.kind);
  return ok(
    [
      `Completed the ${id} interview. Outputs: ${outputs.map((output) => output.path).join(', ')}.${note}`,
      'Ship the outputs: commit them, push the branch and open a pull request. Every build session starts from origin/main, so it reads them only once they merge.',
      gate.outcome === 'applied'
        ? 'Every interview is complete. Run /build start once the outputs are on origin/main.'
        : gate.reason,
    ].join('\n\n'),
  );
};
