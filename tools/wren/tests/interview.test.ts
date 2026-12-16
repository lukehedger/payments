import { describe, expect, test } from 'bun:test';
import {
  answerQuestion,
  completeInterview,
  type InterviewRecord,
  nextQuestion,
  notStarted,
  type Outcome,
  pauseInterview,
  progressOf,
  redoInterview,
  resumeInterview,
  startInterview,
} from '../orchestrator/interview.ts';
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import { answeredRecord } from './answers.ts';

const ticketing = INTERVIEWS.ticketing;

const applied = (outcome: Outcome<InterviewRecord>): InterviewRecord => {
  if (outcome.outcome === 'refused') throw new Error(outcome.reason);
  return outcome.value;
};

const started = (): InterviewRecord =>
  applied(startInterview(notStarted('ticketing', ticketing)));

describe('the interview lifecycle', () => {
  test('starts, pauses and resumes at the next unanswered question', () => {
    const answered = applied(
      answerQuestion(ticketing, started(), 'greenfield', 'tracker', 'github'),
    );
    const paused = applied(pauseInterview(answered));
    const resumed = applied(resumeInterview(ticketing, paused));

    expect(paused.status).toBe('paused');
    expect(resumed.status).toBe('in-progress');
    expect(nextQuestion(ticketing, resumed.answers, 'greenfield')?.id).toBe(
      'github-repository',
    );
  });

  test('refuses an answer while the interview is paused', () => {
    const paused = applied(pauseInterview(started()));

    expect(
      answerQuestion(ticketing, paused, 'greenfield', 'tracker', 'jira'),
    ).toEqual({
      outcome: 'refused',
      reason:
        'The ticketing interview is paused. Resume it with /interview resume ticketing.',
    });
  });

  test('refuses to start an interview twice and to resume one that never started', () => {
    expect(startInterview(started()).outcome).toBe('refused');
    expect(
      resumeInterview(ticketing, notStarted('ticketing', ticketing)).outcome,
    ).toBe('refused');
  });

  test('redo clears the answers and starts a new attempt', () => {
    const complete = answeredRecord('ticketing', 'greenfield', 'complete');
    const redone = applied(redoInterview(ticketing, complete));

    expect(redone).toMatchObject({
      status: 'in-progress',
      attempt: 2,
      answers: {},
    });
    expect(resumeInterview(ticketing, complete).outcome).toBe('refused');
  });

  test('refuses to resume answers given against an older script', () => {
    const stale = {
      ...applied(pauseInterview(started())),
      scriptVersion: ticketing.version - 1,
    };

    expect(resumeInterview(ticketing, stale).outcome).toBe('refused');
    expect(
      completeInterview(
        ticketing,
        { ...answeredRecord('ticketing', 'greenfield'), scriptVersion: 0 },
        'greenfield',
      ).outcome,
    ).toBe('refused');
    expect(applied(redoInterview(ticketing, stale)).scriptVersion).toBe(
      ticketing.version,
    );
  });
});

describe('the questions', () => {
  test('an answer decides which later questions apply', () => {
    const github = applied(
      answerQuestion(ticketing, started(), 'greenfield', 'tracker', 'github'),
    );
    const jira = applied(
      answerQuestion(ticketing, github, 'greenfield', 'tracker', 'jira'),
    );

    expect(nextQuestion(ticketing, jira.answers, 'greenfield')?.id).toBe(
      'jira-site',
    );
    expect(jira.answers).toEqual({ tracker: 'jira' });
    expect(
      answerQuestion(
        ticketing,
        jira,
        'greenfield',
        'github-repository',
        'org/repo',
      ).outcome,
    ).toBe('refused');
  });

  test('a choice question refuses an answer outside its choices', () => {
    expect(
      answerQuestion(ticketing, started(), 'greenfield', 'tracker', 'trello'),
    ).toEqual({
      outcome: 'refused',
      reason: 'The answer to tracker must be one of github, jira.',
    });
  });

  test('a question for migrations applies only to a migration', () => {
    const greenfield = answeredRecord('sdlc', 'greenfield');
    const migration = answeredRecord('sdlc', 'migration');

    expect(greenfield.answers['migration-scope']).toBeUndefined();
    expect(migration.answers['migration-scope']).toBeDefined();
    expect(progressOf(INTERVIEWS.sdlc, greenfield, 'greenfield').total).toBe(
      progressOf(INTERVIEWS.sdlc, migration, 'migration').total - 1,
    );
  });

  test('completes only once every applicable question has an answer', () => {
    expect(completeInterview(ticketing, started(), 'greenfield')).toEqual({
      outcome: 'refused',
      reason: 'The ticketing interview still needs an answer to tracker.',
    });
    expect(
      applied(
        completeInterview(
          ticketing,
          answeredRecord('ticketing', 'greenfield'),
          'greenfield',
        ),
      ).status,
    ).toBe('complete');
  });
});
