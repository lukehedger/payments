import { describe, expect, test } from 'bun:test';
import {
  buildGate,
  failStep,
  mergeStep,
  planFor,
  retryStep,
  runnableSteps,
  shipStep,
  type StepRecord,
  startStep,
} from '../orchestrator/build-plan.ts';
import type { InterviewRecord, Outcome } from '../orchestrator/interview.ts';
import {
  INTERVIEW_IDS,
  type InterviewId,
  type ProjectKind,
  type StepId,
} from '../orchestrator/vocabulary.ts';
import { answeredRecord } from './answers.ts';

const interviews = (
  kind: ProjectKind,
  incomplete: readonly InterviewId[] = [],
): Readonly<Record<InterviewId, InterviewRecord>> => ({
  domain: answeredRecord(
    'domain',
    kind,
    incomplete.includes('domain') ? 'paused' : 'complete',
  ),
  architecture: answeredRecord(
    'architecture',
    kind,
    incomplete.includes('architecture') ? 'paused' : 'complete',
  ),
  ticketing: answeredRecord(
    'ticketing',
    kind,
    incomplete.includes('ticketing') ? 'paused' : 'complete',
  ),
  sdlc: answeredRecord(
    'sdlc',
    kind,
    incomplete.includes('sdlc') ? 'paused' : 'complete',
  ),
  migration: answeredRecord(
    'migration',
    kind,
    incomplete.includes('migration') ? 'not-started' : 'complete',
  ),
});

const applied = (outcome: Outcome<StepRecord>): StepRecord => {
  if (outcome.outcome === 'refused') throw new Error(outcome.reason);
  return outcome.value;
};

const pending = (id: StepId): StepRecord => ({
  id,
  attempt: 1,
  status: 'pending',
});

const complete = (id: StepId): StepRecord => ({
  id,
  attempt: 1,
  status: 'complete',
  pullRequest: 'pr',
  summary: '',
});

const runnableIds = (
  steps: readonly StepRecord[],
  kind: ProjectKind,
): readonly StepId[] => runnableSteps(steps, kind).map((step) => step.id);

describe('the build gate', () => {
  test('refuses until every required interview is complete', () => {
    expect(
      buildGate(interviews('greenfield', ['domain', 'sdlc']), 'greenfield'),
    ).toEqual({
      outcome: 'refused',
      reason:
        'The build starts once every interview is complete. Still to complete: domain, sdlc.',
    });
  });

  test('needs no migration interview for a greenfield project', () => {
    expect(
      buildGate(interviews('greenfield', ['migration']), 'greenfield').outcome,
    ).toBe('applied');
  });

  test('needs the migration interview for a migration', () => {
    expect(
      buildGate(interviews('migration', ['migration']), 'migration').outcome,
    ).toBe('refused');
    expect(buildGate(interviews('migration'), 'migration')).toEqual({
      outcome: 'applied',
      value: ['core', 'shell', 'infra', 'pipelines', 'prepare-migration'],
    });
  });

  test('lists every interview id once', () => {
    expect(new Set(INTERVIEW_IDS).size).toBe(5);
  });
});

describe('the step order', () => {
  test('runs core first, then shell, infra and pipelines in a greenfield project', () => {
    const steps = planFor('greenfield').map(pending);
    const order = ['core', 'shell', 'infra', 'pipelines'] as const;
    const reached = order.reduce<readonly StepRecord[]>((current, id) => {
      expect(runnableIds(current, 'greenfield')).toEqual([id]);
      return current.map((step) => (step.id === id ? complete(id) : step));
    }, steps);

    expect(runnableIds(reached, 'greenfield')).toEqual([]);
  });

  test('prepares a migration beside the core and builds the shell after both', () => {
    const steps = planFor('migration').map(pending);
    const coreDone = steps.map((step) =>
      step.id === 'core' ? complete('core') : step,
    );
    const bothDone = coreDone.map((step) =>
      step.id === 'prepare-migration' ? complete('prepare-migration') : step,
    );

    expect(runnableIds(steps, 'migration')).toEqual([
      'core',
      'prepare-migration',
    ]);
    expect(runnableIds(coreDone, 'migration')).toEqual(['prepare-migration']);
    expect(runnableIds(bothDone, 'migration')).toEqual(['shell']);
  });

  test('waits for a step in review, because the next session starts from origin/main', () => {
    const steps = [
      applied(
        shipStep(applied(startStep(pending('core'), 'agent-1')), 'pr', 'done'),
      ),
      pending('shell'),
    ];

    expect(runnableIds(steps, 'greenfield')).toEqual([]);
  });
});

describe('a step', () => {
  test('runs, ships, merges and completes', () => {
    const running = applied(startStep(pending('core'), 'agent-1'));
    const review = applied(
      shipStep(
        running,
        'https://github.com/org/repo/pull/1',
        'Built the core.',
      ),
    );

    expect(applied(mergeStep(review))).toEqual({
      id: 'core',
      attempt: 1,
      status: 'complete',
      pullRequest: 'https://github.com/org/repo/pull/1',
      summary: 'Built the core.',
    });
  });

  test('fails and runs again as a new attempt with its ticket', () => {
    const running = applied(
      startStep({ ...pending('core'), ticket: 'PAY-1' }, 'agent-1'),
    );
    const failed = applied(
      failStep(running, 'The session ended without a report.'),
    );

    expect(applied(retryStep(failed))).toEqual({
      id: 'core',
      attempt: 2,
      status: 'pending',
      ticket: 'PAY-1',
    });
  });

  test('refuses a transition from the wrong status', () => {
    expect(startStep(complete('core'), 'agent-1').outcome).toBe('refused');
    expect(shipStep(pending('core'), 'pr', '').outcome).toBe('refused');
    expect(retryStep(pending('core')).outcome).toBe('refused');
  });
});
