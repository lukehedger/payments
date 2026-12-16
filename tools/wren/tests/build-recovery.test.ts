import { describe, expect, test } from 'bun:test';
import {
  runBuild,
  showDisplay,
  startBuild,
} from '../orchestrator/build-commands.ts';
import { requiredInterviews } from '../orchestrator/build-plan.ts';
import {
  redo,
  retry,
  setAutoAdvance,
  skip,
} from '../orchestrator/build-recovery.ts';
import {
  markStarted,
  recordReport,
  recordSessionEnd,
} from '../orchestrator/build-sessions.ts';
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import type { Result } from '../orchestrator/result.ts';
import { INTERVIEW_IDS } from '../orchestrator/vocabulary.ts';
import { answeredRecord } from './answers.ts';
import { createFakes, type Fakes } from './fake-store.ts';

const COMMIT = 'a'.repeat(40);

const claimed = (result: Result): readonly string[] =>
  (result.claims ?? []).map((claim) => claim.step);

/** A greenfield build whose core is claimed. */
const started = async (): Promise<{ fakes: Fakes; first: Result }> => {
  const fakes = createFakes('greenfield');
  for (const id of INTERVIEW_IDS)
    fakes.store.writeInterview(answeredRecord(id, 'greenfield', 'complete'));
  for (const id of requiredInterviews('greenfield'))
    for (const output of INTERVIEWS[id].outputs)
      fakes.main.set(output.path, 'Written.');
  await startBuild(fakes);
  return { fakes, first: await runBuild(fakes) };
};

/** Runs a claimed step's session until its commit is on origin/main. */
const ship = (
  fakes: Fakes,
  claimResult: Result,
  agentId = 'agent-1',
): Promise<Result> => {
  const [claim] = claimResult.claims ?? [];
  if (claim === undefined) throw new Error('Nothing was claimed.');
  markStarted(fakes.store, claim.step, claim.claimId, agentId);
  fakes.commits.add(COMMIT);
  return recordReport(fakes, claim.step, {
    outcome: 'shipped',
    commit: COMMIT,
    summary: 'Built.',
  });
};

describe('recovering a step', () => {
  test('runs a failed step again on a retry', async () => {
    const { fakes, first } = await started();
    const [claim] = first.claims ?? [];
    if (claim === undefined) throw new Error('Nothing was claimed.');
    markStarted(fakes.store, 'core', claim.claimId, 'agent-1');
    recordSessionEnd(fakes.store, 'agent-1');

    expect(claimed(await retry(fakes, 'core'))).toEqual(['core']);
  });

  test('skips a step a person built, so the next one starts', async () => {
    const { fakes, first } = await started();
    const [claim] = first.claims ?? [];
    if (claim === undefined) throw new Error('Nothing was claimed.');

    expect((await skip(fakes, 'core', 'Built by hand.')).text).toBe(
      'The core step is starting, so it cannot skip.',
    );
    markStarted(fakes.store, 'core', claim.claimId, 'agent-1');
    await recordReport(fakes, 'core', { outcome: 'blocked', reason: 'Stuck.' });
    const skipped = await skip(fakes, 'core', 'Built by hand.');

    expect(skipped.text).toBe('The core step was skipped.');
    expect(claimed(skipped)).toEqual(['shell']);
    expect(showDisplay(fakes).pane).toContain(
      '| skipped | - | Built by hand. |',
    );
  });

  test('redoes a complete step from origin/main and names the steps built on it', async () => {
    const { fakes, first } = await started();
    await ship(fakes, first);
    await ship(fakes, await runBuild(fakes), 'agent-2');

    const redone = await redo(fakes, 'core');

    expect(redone.text).toBe(
      'The core step is pending. These steps already built on it: shell (complete). Run /build redo for each one the change reaches.',
    );
    expect(claimed(redone)).toEqual(['core', 'infra']);
    expect(redone.claims?.[0]?.prompt).toContain(
      `This step ran before and pushed ${COMMIT}: Built.`,
    );
    expect((await redo(fakes, 'pipelines')).text).toBe(
      'The pipelines step is pending, so it cannot run again from origin/main.',
    );
  });
});

describe('auto-advance', () => {
  test('starts off, and turning it on claims the steps that can start', async () => {
    const fakes = createFakes('greenfield');
    expect((await setAutoAdvance(fakes, true)).exitCode).toBe(1);

    const { fakes: running } = await started();
    expect(running.store.isAutoAdvance()).toBe(false);
    expect((await setAutoAdvance(running, false)).text).toBe(
      'Auto-advance is off. Run /build to start the steps that are ready.',
    );
    const on = await setAutoAdvance(running, true);
    expect(on.text).toBe(
      'Auto-advance is on. The build starts each step once it can.\nNo step can start yet.',
    );
    expect(running.store.isAutoAdvance()).toBe(true);
  });
});
