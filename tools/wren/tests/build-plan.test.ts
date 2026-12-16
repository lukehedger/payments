import { describe, expect, test } from 'bun:test';
import {
  buildGate,
  downstreamOf,
  isWatching,
  planFor,
  runnableSteps,
  type StepRecord,
  stepGate,
  stepState,
} from '../orchestrator/build-plan.ts';
import type { InterviewRecord, Outcome } from '../orchestrator/interview.ts';
import {
  claimStep,
  shipStep,
  skipStep,
  startStep,
} from '../orchestrator/step-transitions.ts';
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

const AT = '2026-01-01T00:00:00.000Z';

const PULL_REQUEST = 'https://github.com/org/repo/pull/1';

const run = (step: StepRecord, agentId = 'agent-1'): StepRecord =>
  applied(
    startStep(applied(claimStep(step, 'claim-1', AT)), 'claim-1', agentId),
  );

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
  incomplete: readonly InterviewId[] = [],
): readonly StepId[] =>
  runnableSteps(steps, interviews(kind, incomplete), kind).map(
    (step) => step.id,
  );

describe('the build gate', () => {
  test('refuses until a starting step has its required interviews complete', () => {
    expect(
      buildGate(interviews('greenfield', ['domain', 'sdlc']), 'greenfield'),
    ).toEqual({
      outcome: 'refused',
      reason: 'No build step can start yet. The core step waits for domain.',
    });
  });

  test('lets core start without ticketing or sdlc', () => {
    expect(
      buildGate(interviews('greenfield', ['ticketing', 'sdlc']), 'greenfield'),
    ).toEqual({
      outcome: 'applied',
      value: ['core'],
    });
  });

  test('refuses an interview completed against an older script', () => {
    const allComplete = interviews('greenfield');
    const staleArchitecture = { ...allComplete.architecture, scriptVersion: 0 };
    const staleSdlc = { ...allComplete.sdlc, scriptVersion: 0 };

    expect(
      buildGate(
        { ...allComplete, architecture: staleArchitecture },
        'greenfield',
      ),
    ).toMatchObject({
      outcome: 'refused',
      reason: expect.stringContaining('Redo the interview.'),
    });
    expect(
      stepGate('pipelines', { ...allComplete, sdlc: staleSdlc }, 'greenfield'),
    ).toMatchObject({
      outcome: 'refused',
      reason: expect.stringContaining('Redo the interview.'),
    });
  });

  test('needs no migration interview for a greenfield project', () => {
    expect(
      buildGate(interviews('greenfield', ['migration']), 'greenfield'),
    ).toEqual({
      outcome: 'applied',
      value: ['core'],
    });
  });

  test('lets either core or prepare-migration start a migration once its own interviews complete', () => {
    expect(
      buildGate(
        interviews('migration', ['domain', 'architecture', 'migration']),
        'migration',
      ),
    ).toEqual({
      outcome: 'refused',
      reason:
        'No build step can start yet. The core step waits for domain, architecture. The prepare-migration step waits for migration.',
    });
    expect(
      buildGate(
        interviews('migration', [
          'domain',
          'architecture',
          'ticketing',
          'sdlc',
        ]),
        'migration',
      ),
    ).toEqual({
      outcome: 'applied',
      value: ['prepare-migration'],
    });
    expect(
      buildGate(
        interviews('migration', ['migration', 'ticketing', 'sdlc']),
        'migration',
      ),
    ).toEqual({
      outcome: 'applied',
      value: ['core'],
    });
    expect(buildGate(interviews('migration'), 'migration')).toEqual({
      outcome: 'applied',
      value: ['core', 'prepare-migration'],
    });
  });

  test('lists every interview id once', () => {
    expect(new Set(INTERVIEW_IDS).size).toBe(5);
  });
});

describe('the step order', () => {
  test('runs core, shell and infra without ticketing or sdlc and holds pipelines for sdlc', () => {
    const steps = planFor('greenfield').map(pending);
    const withoutSdlc = ['ticketing', 'sdlc'] as const;
    const afterInfra = (['core', 'shell', 'infra'] as const).reduce<
      readonly StepRecord[]
    >((current, id) => {
      expect(runnableIds(current, 'greenfield', withoutSdlc)).toEqual([id]);
      return current.map((step) => (step.id === id ? complete(id) : step));
    }, steps);

    expect(runnableIds(afterInfra, 'greenfield', withoutSdlc)).toEqual([]);
    expect(runnableIds(afterInfra, 'greenfield', ['ticketing'])).toEqual([
      'pipelines',
    ]);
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
    expect(runnableIds(steps, 'migration', ['migration'])).toEqual(['core']);
    expect(runnableIds(steps, 'migration', ['domain', 'architecture'])).toEqual(
      ['prepare-migration'],
    );
    expect(runnableIds(coreDone, 'migration')).toEqual(['prepare-migration']);
    expect(runnableIds(bothDone, 'migration')).toEqual(['shell']);
  });

  test('waits for a step in review, because the next session starts from origin/main', () => {
    const steps = [
      applied(shipStep(run(pending('core')), 'pr', 'done')),
      pending('shell'),
    ];

    expect(runnableIds(steps, 'greenfield')).toEqual([]);
  });

  test('lets a skipped step unblock the steps that depend on it', () => {
    const steps = [
      applied(skipStep(pending('core'), 'Built by hand.')),
      pending('shell'),
    ];

    expect(runnableIds(steps, 'greenfield')).toEqual(['shell']);
  });

  test('names every step downstream of one', () => {
    expect(downstreamOf('core', 'greenfield')).toEqual([
      'shell',
      'infra',
      'pipelines',
    ]);
    expect(downstreamOf('prepare-migration', 'migration')).toEqual([
      'shell',
      'infra',
      'pipelines',
    ]);
    expect(downstreamOf('pipelines', 'greenfield')).toEqual([]);
  });
});

describe('the periodic tick', () => {
  const all = interviews('greenfield');

  test('watches a pull request in review whether or not auto-advance is on', () => {
    const steps = [
      applied(shipStep(run(pending('core')), PULL_REQUEST, '')),
      pending('shell'),
    ];

    expect(isWatching(steps, all, 'greenfield', false)).toBe(true);
  });

  test('watches a step that can start only with auto-advance on', () => {
    const steps = [pending('core'), pending('shell')];

    expect(isWatching(steps, all, 'greenfield', false)).toBe(false);
    expect(isWatching(steps, all, 'greenfield', true)).toBe(true);
  });

  test('has nothing to watch while a step runs and the rest wait for it', () => {
    const steps = [run(pending('core')), pending('shell')];

    expect(isWatching(steps, all, 'greenfield', true)).toBe(false);
  });
});

describe('the status of a step', () => {
  test('reads as a sentence for every status', () => {
    expect(
      (
        [
          'pending',
          'starting',
          'running',
          'review',
          'complete',
          'skipped',
          'failed',
        ] as const
      ).map((status) => stepState({ id: 'core', status })),
    ).toEqual([
      'The core step is pending',
      'The core step is starting',
      'The core step is running',
      'The core step is in review',
      'The core step is complete',
      'The core step was skipped',
      'The core step failed',
    ]);
  });
});
