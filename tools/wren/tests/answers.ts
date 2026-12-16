import {
  type InterviewRecord,
  nextQuestion,
} from '../orchestrator/interview.ts';
// Answers every question a script asks a project, choosing the first choice where there are choices.
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import type { InterviewId, ProjectKind } from '../orchestrator/vocabulary.ts';

export const answerFor = (choices: readonly string[] | undefined): string =>
  choices?.[0] ?? 'An answer';

export const answeredRecord = (
  id: InterviewId,
  kind: ProjectKind,
  status: InterviewRecord['status'] = 'in-progress',
  overrides: Readonly<Record<string, string>> = {},
): InterviewRecord => {
  const script = INTERVIEWS[id];
  const answer = (
    answers: Readonly<Record<string, string>>,
  ): Readonly<Record<string, string>> => {
    const next = nextQuestion(script, answers, kind);
    if (next === undefined) return answers;
    return answer({
      ...answers,
      [next.id]: overrides[next.id] ?? answerFor(next.choices),
    });
  };
  return {
    id,
    status,
    scriptVersion: script.version,
    attempt: 1,
    answers: answer({}),
  };
};
