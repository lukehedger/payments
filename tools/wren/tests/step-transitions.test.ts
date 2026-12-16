import { describe, expect, test } from 'bun:test';
import { type StepRecord } from '../orchestrator/build-plan.ts';
import type { Outcome } from '../orchestrator/interview.ts';
import {
  claimStep,
  failStep,
  redoStep,
  releaseStep,
  retryStep,
  shipStep,
  skipStep,
  startStep,
} from '../orchestrator/step-transitions.ts';
import type { StepId } from '../orchestrator/vocabulary.ts';

const AT = '2026-01-01T00:00:00.000Z';

const COMMIT = 'a'.repeat(40);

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
  commit: COMMIT,
  summary: '',
});

const run = (step: StepRecord, agentId = 'agent-1'): StepRecord =>
  applied(
    startStep(applied(claimStep(step, 'claim-1', AT)), 'claim-1', agentId),
  );

describe('a step', () => {
  test('is claimed, runs and completes when it ships its commit', () => {
    expect(
      applied(shipStep(run(pending('core')), COMMIT, 'Built the core.')),
    ).toEqual({
      id: 'core',
      attempt: 1,
      status: 'complete',
      commit: COMMIT,
      summary: 'Built the core.',
    });
  });

  test('binds a session only with the claim that reserved it', () => {
    const claimed = applied(claimStep(pending('core'), 'claim-1', AT));

    expect(startStep(claimed, 'claim-2', 'agent-1')).toEqual({
      outcome: 'refused',
      reason: 'The core step is claimed by another spawn.',
    });
    expect(claimStep(claimed, 'claim-2', AT).outcome).toBe('refused');
    expect(releaseStep(claimed, 'claim-2').outcome).toBe('refused');
    expect(applied(releaseStep(claimed, 'claim-1'))).toEqual(pending('core'));
  });

  test('fails and runs again as a new attempt with its ticket', () => {
    const running = run({ ...pending('core'), ticket: 'PAY-1' });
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

  test('runs again after it completes, with the commit it pushed as the work to refine', () => {
    const shipped = applied(shipStep(run(pending('core')), COMMIT, 'Built.'));
    const redone = applied(redoStep(shipped));

    expect(redone).toEqual({
      id: 'core',
      attempt: 2,
      status: 'pending',
      prior: { commit: COMMIT, summary: 'Built.' },
    });
    const released = applied(
      releaseStep(applied(claimStep(redone, 'claim-2', AT)), 'claim-2'),
    );
    expect(released).toEqual(redone);
  });

  test('runs again after a skip with no commit to refine', () => {
    const skipped = applied(skipStep(pending('core'), 'Built by hand.'));

    expect(applied(redoStep(skipped))).toEqual({
      id: 'core',
      attempt: 2,
      status: 'pending',
    });
  });

  test('skips from pending or failed, and never while a session owns it', () => {
    expect(applied(skipStep(pending('core'), 'Built by hand.'))).toEqual({
      id: 'core',
      attempt: 1,
      status: 'skipped',
      reason: 'Built by hand.',
    });
    const failed = applied(failStep(run(pending('core')), 'Blocked.'));
    expect(applied(skipStep(failed, 'Built by hand.'))).toMatchObject({
      status: 'skipped',
    });
    expect(skipStep(run(pending('core')), 'Built by hand.').outcome).toBe(
      'refused',
    );
    expect(skipStep(complete('core'), 'Built by hand.').outcome).toBe(
      'refused',
    );
  });

  test('refuses a transition from the wrong status', () => {
    expect(startStep(complete('core'), 'claim-1', 'agent-1').outcome).toBe(
      'refused',
    );
    expect(startStep(pending('core'), 'claim-1', 'agent-1').outcome).toBe(
      'refused',
    );
    expect(shipStep(pending('core'), COMMIT, '').outcome).toBe('refused');
    expect(shipStep(complete('core'), COMMIT, '').outcome).toBe('refused');
    expect(failStep(complete('core'), 'Late.').outcome).toBe('refused');
    expect(retryStep(pending('core')).outcome).toBe('refused');
    expect(redoStep(pending('core')).outcome).toBe('refused');
  });
});
