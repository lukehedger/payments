// The lifecycle of one interview. It imports no Node module, because the Claude Code mod imports it.
import type { Gate, InterviewScript, Question } from './script.ts';
import type {
  InterviewId,
  InterviewStatus,
  ProjectKind,
} from './vocabulary.ts';

/** Answers by question id. */
export type Answers = Readonly<Record<string, string>>;

export type InterviewRecord = {
  readonly id: InterviewId;
  readonly status: InterviewStatus;
  /** The script version the answers were given against. */
  readonly scriptVersion: number;
  /** Raised by each redo, so the answers of an earlier attempt stay in the transcript. */
  readonly attempt: number;
  readonly answers: Answers;
};

export type Outcome<Value> =
  | { readonly outcome: 'applied'; readonly value: Value }
  | { readonly outcome: 'refused'; readonly reason: string };

const applied = <Value>(value: Value): Outcome<Value> => ({
  outcome: 'applied',
  value,
});

const refused = <Value>(reason: string): Outcome<Value> => ({
  outcome: 'refused',
  reason,
});

export const notStarted = (
  id: InterviewId,
  script: InterviewScript,
): InterviewRecord => ({
  id,
  status: 'not-started',
  scriptVersion: script.version,
  attempt: 1,
  answers: {},
});

const gateHolds = (
  gate: Gate,
  answers: Answers,
  kind: ProjectKind,
): boolean => {
  if ('projectKind' in gate) return gate.projectKind === kind;
  const answer = answers[gate.question];
  return answer !== undefined && gate.isOneOf.includes(answer);
};

/** The questions this project must answer, in script order, given the answers so far. */
export const applicableQuestions = (
  script: InterviewScript,
  answers: Answers,
  kind: ProjectKind,
): readonly Question[] =>
  script.sections
    .flatMap((section) => section.questions)
    .filter(
      (question) =>
        question.when === undefined || gateHolds(question.when, answers, kind),
    );

/** Drops each answer whose question no longer applies, such as the GitHub answers once the tracker is Jira. */
const applicableAnswers = (
  script: InterviewScript,
  answers: Answers,
  kind: ProjectKind,
): Answers => {
  const kept = Object.fromEntries(
    applicableQuestions(script, answers, kind).flatMap((question) => {
      const answer = answers[question.id];
      return answer === undefined ? [] : [[question.id, answer]];
    }),
  );
  // A dropped answer can gate another question, so drop again until nothing changes.
  return Object.keys(kept).length === Object.keys(answers).length
    ? kept
    : applicableAnswers(script, kept, kind);
};

export const nextQuestion = (
  script: InterviewScript,
  answers: Answers,
  kind: ProjectKind,
): Question | undefined =>
  applicableQuestions(script, answers, kind).find(
    (question) => answers[question.id] === undefined,
  );

export type Progress = { readonly answered: number; readonly total: number };

export const progressOf = (
  script: InterviewScript,
  record: InterviewRecord,
  kind: ProjectKind,
): Progress => {
  const questions = applicableQuestions(script, record.answers, kind);
  return {
    answered: questions.filter(
      (question) => record.answers[question.id] !== undefined,
    ).length,
    total: questions.length,
  };
};

export const isRequired = (
  script: InterviewScript,
  kind: ProjectKind,
): boolean => script.requiredFor.includes(kind);

export const staleScript = (
  script: InterviewScript,
  record: InterviewRecord,
): string | undefined =>
  record.scriptVersion === script.version
    ? undefined
    : `The ${script.title} script changed from version ${record.scriptVersion} to ${script.version} since the answers were given. Redo the interview.`;

export const startInterview = (
  record: InterviewRecord,
): Outcome<InterviewRecord> => {
  if (record.status !== 'not-started') {
    return refused(
      `The ${record.id} interview is ${record.status}. ${hintFor(record.status, record.id)}`,
    );
  }
  return applied({ ...record, status: 'in-progress' });
};

export const resumeInterview = (
  script: InterviewScript,
  record: InterviewRecord,
): Outcome<InterviewRecord> => {
  if (record.status === 'not-started' || record.status === 'complete') {
    return refused(
      `The ${record.id} interview is ${record.status}. ${hintFor(record.status, record.id)}`,
    );
  }
  const stale = staleScript(script, record);
  if (stale !== undefined) return refused(stale);
  return applied({ ...record, status: 'in-progress' });
};

export const pauseInterview = (
  record: InterviewRecord,
): Outcome<InterviewRecord> => {
  if (record.status !== 'in-progress') {
    return refused(
      `Only an interview in progress can pause. The ${record.id} interview is ${record.status}.`,
    );
  }
  return applied({ ...record, status: 'paused' });
};

/** Clears the answers and starts a new attempt against the current script. */
export const redoInterview = (
  script: InterviewScript,
  record: InterviewRecord,
): Outcome<InterviewRecord> => {
  if (record.status === 'not-started') {
    return refused(
      `The ${record.id} interview has not started. Start it with /interview start ${record.id}.`,
    );
  }
  return applied({
    ...record,
    status: 'in-progress',
    scriptVersion: script.version,
    attempt: record.attempt + 1,
    answers: {},
  });
};

/** Records an answer. An earlier answer may change, which can change the questions that apply. */
export const answerQuestion = (
  script: InterviewScript,
  record: InterviewRecord,
  kind: ProjectKind,
  questionId: string,
  answer: string,
): Outcome<InterviewRecord> => {
  if (record.status !== 'in-progress') {
    return refused(
      `The ${record.id} interview is ${record.status}. ${hintFor(record.status, record.id)}`,
    );
  }
  const stale = staleScript(script, record);
  if (stale !== undefined) return refused(stale);
  const question = applicableQuestions(script, record.answers, kind).find(
    (candidate) => candidate.id === questionId,
  );
  if (question === undefined) {
    return refused(
      `The ${record.id} interview has no question ${questionId} that applies to this project.`,
    );
  }
  const trimmed = answer.trim();
  if (trimmed === '') return refused(`The answer to ${questionId} is empty.`);
  if (question.choices !== undefined && !question.choices.includes(trimmed)) {
    return refused(
      `The answer to ${questionId} must be one of ${question.choices.join(', ')}.`,
    );
  }
  return applied({
    ...record,
    answers: applicableAnswers(
      script,
      { ...record.answers, [questionId]: trimmed },
      kind,
    ),
  });
};

/** Completes an interview whose every applicable question has an answer. The caller checks the outputs. */
export const completeInterview = (
  script: InterviewScript,
  record: InterviewRecord,
  kind: ProjectKind,
): Outcome<InterviewRecord> => {
  if (record.status !== 'in-progress') {
    return refused(
      `The ${record.id} interview is ${record.status}. ${hintFor(record.status, record.id)}`,
    );
  }
  const stale = staleScript(script, record);
  if (stale !== undefined) return refused(stale);
  const next = nextQuestion(script, record.answers, kind);
  if (next !== undefined) {
    return refused(
      `The ${record.id} interview still needs an answer to ${next.id}.`,
    );
  }
  return applied({ ...record, status: 'complete' });
};

const hintFor = (status: InterviewStatus, id: InterviewId): string => {
  switch (status) {
    case 'not-started':
      return `Start it with /interview start ${id}.`;
    case 'in-progress':
      return `Continue it with /interview resume ${id}.`;
    case 'paused':
      return `Resume it with /interview resume ${id}.`;
    case 'complete':
      return `Redo it with /interview redo ${id}.`;
    default: {
      const unhandled: never = status;
      throw new Error(`Unhandled interview status ${String(unhandled)}`);
    }
  }
};
