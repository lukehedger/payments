import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  claimRunnable,
  continueBuild,
  recordTicket,
  runBuild,
  showDisplay,
  startBuild,
  tickBuild,
  watchesBuild,
} from '../orchestrator/build-commands.ts';
import { requiredInterviews } from '../orchestrator/build-plan.ts';
import { setAutoAdvance } from '../orchestrator/build-recovery.ts';
import { markStarted, recordReport } from '../orchestrator/build-sessions.ts';
import { INTERVIEWS } from '../orchestrator/interviews/index.ts';
import type { Result } from '../orchestrator/result.ts';
import {
  INTERVIEW_IDS,
  type InterviewId,
  type ProjectKind,
} from '../orchestrator/vocabulary.ts';
import { answeredRecord } from './answers.ts';
import { createFakes, type Fakes } from './fake-store.ts';

const COMMIT = 'a'.repeat(40);

const completeInterview = (
  fakes: Fakes,
  kind: ProjectKind,
  id: InterviewId,
): void => {
  fakes.store.writeInterview(answeredRecord(id, kind, 'complete'));
  for (const output of INTERVIEWS[id].outputs)
    fakes.main.set(output.path, 'Written.');
};

const completeInterviews = (fakes: Fakes, kind: ProjectKind): void => {
  for (const id of INTERVIEW_IDS)
    fakes.store.writeInterview(answeredRecord(id, kind, 'complete'));
  for (const id of requiredInterviews(kind))
    for (const output of INTERVIEWS[id].outputs)
      fakes.main.set(output.path, 'Written.');
};

const claimed = (result: Result): readonly string[] =>
  (result.claims ?? []).map((claim) => claim.step);

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

describe('starting the build', () => {
  test('refuses while no starting step has its required interviews complete', async () => {
    const fakes = createFakes('greenfield');
    fakes.store.writeInterview(
      answeredRecord('domain', 'greenfield', 'complete'),
    );

    expect(await startBuild(fakes)).toEqual({
      exitCode: 1,
      text: 'No build step can start yet. The core step waits for architecture.',
    });
    expect(claimed(await claimRunnable(fakes))).toEqual([]);
  });

  test('starts core without ticketing or sdlc and arms immediately', async () => {
    const fakes = createFakes('greenfield');
    completeInterview(fakes, 'greenfield', 'domain');
    completeInterview(fakes, 'greenfield', 'architecture');

    expect(showDisplay(fakes).pane).toContain(
      'Ready to start: core. Run `/build start`.',
    );
    const started = await startBuild(fakes);

    expect(started.text).toBe(
      'Started the build plan: core, shell, infra, pipelines.',
    );
    expect(started.brief).toBeUndefined();
    expect(claimed(started)).toEqual(['core']);
  });

  test('starts prepare-migration before domain and architecture, even while state-mode blocks remain', async () => {
    const fakes = createFakes('migration');
    completeInterview(fakes, 'migration', 'migration');
    fakes.stateBlocks.push('DOMAIN.md');

    const started = await startBuild(fakes);

    expect(started.text).toBe(
      'Started the build plan: core, shell, infra, pipelines, prepare-migration.',
    );
    expect(claimed(started)).toEqual(['prepare-migration']);
  });

  test('refuses while origin/main lacks an output or still holds its placeholder', async () => {
    const fakes = createFakes('greenfield');
    completeInterviews(fakes, 'greenfield');
    fakes.main.delete('DOMAIN.md');
    fakes.main.set(
      'ARCHITECTURE.md',
      '<!-- The architecture interview writes this section. -->',
    );

    expect((await startBuild(fakes)).text).toBe(
      [
        'Each build session starts from origin/main, which is not ready. Push the interview outputs to main first.',
        '- DOMAIN.md is missing.',
        '- ARCHITECTURE.md still holds <!-- The architecture interview writes this section. -->.',
      ].join('\n'),
    );
  });

  test('refuses while origin/main still holds the version a redone interview replaced', async () => {
    const fakes = createFakes('greenfield');
    completeInterviews(fakes, 'greenfield');
    fakes.store.writeOutputs('domain', 2, [
      {
        path: 'DOMAIN.md',
        sha256: sha256('Redone.'),
        baseSha256: sha256('Written.'),
      },
    ]);

    expect((await startBuild(fakes)).text).toContain(
      'DOMAIN.md is still the version from before the domain interview.',
    );
    fakes.main.set('DOMAIN.md', 'Redone, then edited in review.');
    expect((await startBuild(fakes)).exitCode).toBe(0);
  });

  test('refuses while origin/main still holds state-mode blocks', async () => {
    const fakes = createFakes('greenfield');
    completeInterviews(fakes, 'greenfield');
    fakes.stateBlocks.push('DOMAIN.md');

    expect((await startBuild(fakes)).text).toContain(
      'DOMAIN.md still hold state-mode blocks.',
    );
  });

  test('refuses when origin cannot be fetched', async () => {
    const fakes = createFakes('greenfield');
    completeInterviews(fakes, 'greenfield');
    fakes.origin.isReachable = false;

    expect((await startBuild(fakes)).text).toBe(
      'The build starts from origin/main, and fetching it failed.',
    );
  });

  test('offers tickets and spawns nothing until the offer is answered', async () => {
    const fakes = createFakes('migration');
    completeInterviews(fakes, 'migration');

    const offered = await startBuild(fakes);
    expect(offered.text).toBe(
      'Started the build plan: core, shell, infra, pipelines, prepare-migration. Claude offers to track the steps as tickets before they start.',
    );
    expect(offered.brief).toContain('mcp__wren__build_ticket');
    expect(claimed(offered)).toEqual([]);
    expect((await claimRunnable(fakes)).exitCode).toBe(1);
    expect((await startBuild(fakes)).brief).toContain('mcp__wren__build_run');

    expect(claimed(await runBuild(fakes))).toEqual([
      'core',
      'prepare-migration',
    ]);
    const again = await startBuild(fakes);
    expect(again.brief).toBeUndefined();
    expect(again.text).toBe(
      'The build has already started.\nNo step can start yet.',
    );
  });
});

describe('a running build', () => {
  /** A build whose ticket offer was answered, with its first claims. */
  const started = async (): Promise<{ fakes: Fakes; first: Result }> => {
    const fakes = createFakes('greenfield');
    completeInterviews(fakes, 'greenfield');
    await startBuild(fakes);
    return { fakes, first: await runBuild(fakes) };
  };

  /** Runs the first claim and reports its commit, which `isPushed` puts on origin/main first. */
  const ship = (
    fakes: Fakes,
    first: Result,
    isPushed = true,
  ): Promise<Result> => {
    const [claim] = first.claims ?? [];
    if (claim === undefined) throw new Error('Nothing was claimed.');
    markStarted(fakes.store, claim.step, claim.claimId, 'agent-1');
    if (isPushed) fakes.commits.add(COMMIT);
    return recordReport(fakes, claim.step, {
      outcome: 'shipped',
      commit: COMMIT,
      summary: 'Built.',
    });
  };

  test('claims each step once, so a second call spawns nothing', async () => {
    const { fakes, first } = await started();

    expect(claimed(first)).toEqual(['core']);
    expect(await claimRunnable(fakes)).toEqual({
      exitCode: 0,
      text: 'No step can start yet.',
    });
  });

  test('briefs a step with its ticket', async () => {
    const fakes = createFakes('greenfield');
    completeInterviews(fakes, 'greenfield');
    await startBuild(fakes);
    recordTicket(fakes.store, 'core', '#12');

    expect((await runBuild(fakes)).claims?.[0]?.prompt).toContain(
      'Reference the ticket #12',
    );
  });

  test('completes a step once its commit is on origin/main, and claims the next on /build', async () => {
    const { fakes, first } = await started();

    expect(await ship(fakes, first)).toEqual({
      exitCode: 0,
      text: 'The core step is complete.',
    });
    expect(showDisplay(fakes).band).toBe(
      'arca build 1/4 · core complete · shell ready · infra pending · pipelines pending',
    );
    expect(showDisplay(fakes).pane).toContain(`| ${COMMIT} |`);
    expect(watchesBuild(fakes)).toBe(false);
    expect(await tickBuild(fakes)).toEqual({ exitCode: 0, text: '' });
    expect(claimed(await continueBuild(fakes))).toEqual(['shell']);
  });

  test('refuses a shipped report whose commit is not on origin/main, and keeps the step running', async () => {
    const { fakes, first } = await started();

    expect(await ship(fakes, first, false)).toEqual({
      exitCode: 1,
      text: `origin/main does not hold ${COMMIT}. Push it with git push origin HEAD:main, then report again.`,
    });
    expect(showDisplay(fakes).band).toContain('core running');
  });

  test('claims the next step from the tick with auto-advance on', async () => {
    const { fakes, first } = await started();
    await setAutoAdvance(fakes, true);
    await ship(fakes, first);

    expect(watchesBuild(fakes)).toBe(true);
    const ticked = await tickBuild(fakes);

    expect(claimed(ticked)).toEqual(['shell']);
    expect(showDisplay(fakes).band).toBe(
      'arca build 1/4 auto · core complete · shell starting · infra pending · pipelines pending',
    );
  });

  test('ticks with nothing to do before the build is armed', async () => {
    const fakes = createFakes('greenfield');
    completeInterviews(fakes, 'greenfield');
    await startBuild(fakes);

    expect(watchesBuild(fakes)).toBe(false);
    expect(await tickBuild(fakes)).toEqual({ exitCode: 0, text: '' });
  });

  test('holds pipelines until sdlc completes and reaches origin/main', async () => {
    const fakes = createFakes('greenfield');
    completeInterview(fakes, 'greenfield', 'domain');
    completeInterview(fakes, 'greenfield', 'architecture');
    await startBuild(fakes);
    for (const id of ['core', 'shell', 'infra'] as const) {
      fakes.store.writeStep({
        id,
        attempt: 1,
        status: 'complete',
        commit: COMMIT,
        summary: 'Done.',
      });
    }

    expect(claimed(await claimRunnable(fakes))).toEqual([]);
    expect(showDisplay(fakes).pane).toContain(
      'The pipelines step waits for sdlc.',
    );

    fakes.store.writeInterview(
      answeredRecord('sdlc', 'greenfield', 'complete'),
    );
    const unmerged = await claimRunnable(fakes);
    expect(unmerged.exitCode).toBe(1);
    expect(unmerged.text).toContain('CONTRIBUTING.md is missing.');

    for (const output of INTERVIEWS.sdlc.outputs)
      fakes.main.set(output.path, 'Written.');
    expect(claimed(await claimRunnable(fakes))).toEqual(['pipelines']);
  });

  test('gives back a claim older than its lease, so the step can start again', async () => {
    const { fakes } = await started();
    fakes.clock.now = '2026-01-01T00:04:00.000Z';
    expect(claimed(await claimRunnable(fakes))).toEqual([]);

    fakes.clock.now = '2026-01-01T00:06:00.000Z';
    expect(claimed(await claimRunnable(fakes))).toEqual(['core']);
  });
});
