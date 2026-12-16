import { describe, expect, test } from 'bun:test';
import { runBuild, startBuild } from '../orchestrator/build-commands.ts';
import { requiredInterviews } from '../orchestrator/build-plan.ts';
import {
  markStarted,
  recordReport,
  recordSessionEnd,
  reconcile,
  releaseClaims,
} from '../orchestrator/build-sessions.ts';
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import type { Claim } from '../orchestrator/rpc.ts';
import { INTERVIEW_IDS } from '../orchestrator/vocabulary.ts';
import { answeredRecord } from './answers.ts';
import { createFakes, type Fakes } from './fake-store.ts';

const claimedCore = async (): Promise<{ fakes: Fakes; claim: Claim }> => {
  const fakes = createFakes('greenfield');
  for (const id of INTERVIEW_IDS)
    fakes.store.writeInterview(answeredRecord(id, 'greenfield', 'complete'));
  for (const id of requiredInterviews('greenfield'))
    for (const output of INTERVIEWS[id].outputs)
      fakes.main.set(output.path, 'Written.');
  await startBuild(fakes);
  const [claim] = (await runBuild(fakes)).claims ?? [];
  if (claim === undefined) throw new Error('core was not claimed.');
  return { fakes, claim };
};

const core = (fakes: Fakes) =>
  fakes.store.readSteps().find((step) => step.id === 'core');

describe('a build session', () => {
  test('binds to its step only with the claim the spawn holds', async () => {
    const { fakes, claim } = await claimedCore();

    expect(markStarted(fakes.store, 'core', 'claim-other', 'agent-1')).toEqual({
      exitCode: 1,
      text: 'The core step is claimed by another spawn.',
    });
    expect(
      markStarted(fakes.store, 'core', claim.claimId, 'agent-1').text,
    ).toBe('The core step is running.');
  });

  test('gives its claim back when the spawn is denied', async () => {
    const { fakes, claim } = await claimedCore();

    releaseClaims(fakes.store, [claim], 'Denied.');

    expect(core(fakes)).toEqual({ id: 'core', attempt: 1, status: 'pending' });
  });

  test('fails its step when it ends without a report', async () => {
    const { fakes, claim } = await claimedCore();
    markStarted(fakes.store, 'core', claim.claimId, 'agent-1');

    expect(recordSessionEnd(fakes.store, 'agent-2').text).toBe(
      'No running step belongs to that session.',
    );
    recordSessionEnd(fakes.store, 'agent-1');

    expect(core(fakes)).toMatchObject({
      status: 'failed',
      reason: 'The session ended without a report.',
    });
  });

  test('fails its step when it reports blocked', async () => {
    const { fakes, claim } = await claimedCore();
    markStarted(fakes.store, 'core', claim.claimId, 'agent-1');

    recordReport(fakes.store, 'core', { outcome: 'blocked', reason: 'Stuck.' });

    expect(core(fakes)).toMatchObject({ status: 'failed', reason: 'Stuck.' });
  });
});

describe('reconciling after a restart', () => {
  test('fails a running step whose session is gone', async () => {
    const { fakes, claim } = await claimedCore();
    markStarted(fakes.store, 'core', claim.claimId, 'agent-1');

    expect(reconcile(fakes, ['agent-2']).text).toBe(
      'Lost the sessions of core.',
    );
    expect(core(fakes)?.status).toBe('failed');
  });

  test('keeps a fresh claim, which another session may still spawn, and gives back a stale one', async () => {
    const { fakes } = await claimedCore();

    reconcile(fakes, []);
    expect(core(fakes)?.status).toBe('starting');

    fakes.clock.now = '2026-01-01T01:00:00.000Z';
    reconcile(fakes, []);
    expect(core(fakes)?.status).toBe('pending');
  });
});
