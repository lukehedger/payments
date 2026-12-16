import { type InterviewRecord, nextQuestion, progressOf } from './interview.ts';
// What the orchestrator tells the agent that conducts an interview. It imports no Node module.
import { INTERVIEWS } from './interviews/index.ts';
import type { Question } from './script.ts';
import type { InterviewId, ProjectKind } from './vocabulary.ts';

export const TOOLS = {
  answer: 'mcp__wren__interview_answer',
  complete: 'mcp__wren__interview_complete',
  pause: 'mcp__wren__interview_pause',
  report: 'mcp__wren__build_report',
  ticket: 'mcp__wren__build_ticket',
  run: 'mcp__wren__build_run',
} as const;

/** Answers from other complete interviews that shape this one, such as the state mode. */
export type Decision = {
  readonly interview: InterviewId;
  readonly question: string;
  readonly answer: string;
};

export const questionText = (
  interview: InterviewId,
  question: Question,
): string =>
  [
    `Next question (${interview}/${question.id}): ${question.prompt}`,
    ...(question.guidance === undefined
      ? []
      : [`Guidance: ${question.guidance}`]),
    ...(question.choices === undefined
      ? []
      : [
          `The answer must be one of: ${question.choices.join(', ')}.${question.recommended === undefined ? '' : ` Recommend ${question.recommended}.`}`,
        ]),
  ].join('\n');

export const outputsText = (interview: InterviewId): string => {
  const script = INTERVIEWS[interview];
  return [
    `Every question of the ${interview} interview has an answer. Write its outputs:`,
    ...script.outputs.map(
      (output) =>
        `- ${output.path}, starting from ${output.template}. ${output.instructions}`,
    ),
    'Write them in a worktree, as CLAUDE.md requires: call EnterWorktree first if the session is not in one.',
    `Then call ${TOOLS.complete} with interview "${interview}". It refuses while an output is missing or still holds a placeholder.`,
  ].join('\n');
};

/** The opening instructions for an interview that starts, resumes or restarts. */
export const interviewBrief = (
  record: InterviewRecord,
  kind: ProjectKind,
  decisions: readonly Decision[],
): string => {
  const script = INTERVIEWS[record.id];
  const progress = progressOf(script, record, kind);
  const next = nextQuestion(script, record.answers, kind);
  const answered = Object.entries(record.answers);
  return [
    `Conduct the ${script.title} interview (${record.id}, script version ${script.version}, attempt ${record.attempt}) for this ${kind} project.`,
    script.purpose,
    'Ask one question at a time and wait for the answer. Propose an answer where the project or the earlier answers suggest one, and ask the user to confirm it.',
    `Record each confirmed answer with ${TOOLS.answer}. Its result names the next question. To change an earlier answer, record it again.`,
    `If the user wants to stop, call ${TOOLS.pause}. The interview resumes at its next unanswered question.`,
    ...(decisions.length === 0
      ? []
      : [
          'Decisions from the other interviews:',
          ...decisions.map(
            (decision) =>
              `- ${decision.interview}/${decision.question}: ${decision.answer}`,
          ),
        ]),
    ...(answered.length === 0
      ? []
      : [
          'Answers so far:',
          ...answered.map(([question, answer]) => `- ${question}: ${answer}`),
        ]),
    `Progress: ${progress.answered} of ${progress.total} questions answered.`,
    next === undefined ? outputsText(record.id) : questionText(record.id, next),
  ].join('\n\n');
};

/** Asks the agent to offer one ticket per build step before the sessions start. */
export const ticketOffer = (started: string): string =>
  [
    started,
    'Ask the user whether to track each build step as a ticket. If they agree, create one ticket per step with the tickets skill and the ticket template it holds.',
    `Record each ticket with ${TOOLS.ticket}, so the session for its step references it.`,
    `Then call ${TOOLS.run} to start the steps whose dependencies and interviews are complete. If the user declines the tickets, call ${TOOLS.run} straight away.`,
  ].join('\n\n');
