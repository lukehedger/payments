import { describe, expect, test } from 'bun:test';
import { type StepRecord } from '../orchestrator/build-plan.ts';
import type { Outcome } from '../orchestrator/interview.ts';
import {
  addressStep,
  claimStep,
  failStep,
  mergeStep,
  redoStep,
  releaseStep,
  retryStep,
  shipStep,
  skipStep,
  startStep,
} from '../orchestrator/step-transitions.ts';
import type { StepId } from '../orchestrator/vocabulary.ts';

const AT = '2026-01-01T00:00:00.000Z';

const PULL_REQUEST = 'https://github.com/org/repo/pull/1';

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
  pullRequest: PULL_REQUEST,
  summary: '',
});

const run = (step: StepRecord, agentId = 'agent-1'): StepRecord =>
  applied(
    startStep(applied(claimStep(step, 'claim-1', AT)), 'claim-1', agentId),
  );

describe('a step', () => {
  test('is claimed, runs, ships, merges and completes', () => {
    const review = applied(
      shipStep(run(pending('core')), PULL_REQUEST, 'Built the core.'),
    );

    expect(applied(mergeStep(review))).toEqual({
      id: 'core',
      attempt: 1,
      status: 'complete',
      pullRequest: PULL_REQUEST,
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

  test('runs again after it completes, with the pull request it merged as the work to refine', () => {
    const merged = applied(
      mergeStep(
        applied(shipStep(run(pending('core')), PULL_REQUEST, 'Built.')),
      ),
    );
    const redone = applied(redoStep(merged));

    expect(redone).toEqual({
      id: 'core',
      attempt: 2,
      status: 'pending',
      prior: { pullRequest: PULL_REQUEST, summary: 'Built.', state: 'merged' },
    });
    const released = applied(
      releaseStep(applied(claimStep(redone, 'claim-2', AT)), 'claim-2'),
    );
    expect(released).toEqual(redone);
  });

  test('addresses review feedback on its open pull request and stays in review', () => {
    const review = applied(
      shipStep(run(pending('core')), PULL_REQUEST, 'Built.'),
    );
    const addressing = applied(
      startStep(
        applied(addressStep(review, 'claim-2', AT)),
        'claim-2',
        'agent-2',
      ),
    );

    expect(
      shipStep(addressing, 'https://github.com/org/repo/pull/2', ''),
    ).toEqual({
      outcome: 'refused',
      reason: `This session revises ${PULL_REQUEST}. Push to its branch and report that pull request.`,
    });
    expect(applied(failStep(addressing, 'Blocked.'))).toEqual({
      id: 'core',
      attempt: 1,
      status: 'review',
      pullRequest: PULL_REQUEST,
      summary: 'Built.',
      note: 'Blocked.',
    });
    expect(
      applied(
        releaseStep(applied(addressStep(review, 'claim-3', AT)), 'claim-3'),
      ),
    ).toEqual(review);
    expect(
      applied(shipStep(addressing, PULL_REQUEST, 'Addressed.')),
    ).toMatchObject({
      status: 'review',
      summary: 'Addressed.',
    });
  });

  test('skips from pending, failed or review, and never while a session owns it', () => {
    expect(applied(skipStep(pending('core'), 'Built by hand.'))).toEqual({
      id: 'core',
      attempt: 1,
      status: 'skipped',
      reason: 'Built by hand.',
    });
    expect(skipStep(run(pending('core')), 'Built by hand.').outcome).toBe(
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
    expect(shipStep(pending('core'), 'pr', '').outcome).toBe('refused');
    expect(retryStep(pending('core')).outcome).toBe('refused');
    expect(redoStep(pending('core')).outcome).toBe('refused');
    expect(addressStep(pending('core'), 'claim-1', AT).outcome).toBe('refused');
  });
});
