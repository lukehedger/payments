import { describe, expect, test } from 'claude-code/testing';
import { stopSession } from '../build-runner.ts';
import {
  actions,
  CORE_CLAIM,
  endTurn,
  SYNC_INTERVAL_MS,
  startSession,
  typed,
} from './fake-engine.ts';

describe('the build in the mod', () => {
  test('refuses the build while a starting step waits for its interviews and spawns nothing', async ($, on) => {
    const gate =
      'No build step can start yet. The core step waits for architecture.';
    const spawned: string[] = [];
    on('agent.spawn', (_$, e) => {
      spawned.push(e.prompt);
      return { model: 'opus', agentId: 'agent-1' };
    });
    await startSession($, on, {
      answers: { 'build.start': { isOk: false, text: gate } },
    });

    const result = await $.command.run(typed('build', 'start'));

    expect(result.text).toBe(gate);
    expect(spawned).toEqual([]);
  });

  test('spawns a builder for each claim and gives back a claim whose spawn failed', async ($, on) => {
    const spawned: string[] = [];
    // Only the engine sets the agent id, so a spawn answered here starts no session.
    on('agent.spawn', (_$, e) => {
      spawned.push(`${e.description}: ${e.prompt}`);
      return { model: 'opus' };
    });
    const { calls } = await startSession($, on, {
      answers: {
        'build.start': {
          text: 'Started the build plan.',
          claims: [CORE_CLAIM],
        },
      },
    });

    const result = await $.command.run(typed('build', 'start'));

    expect(spawned).toEqual([
      'Build core: Step: core (Build core), attempt 1.',
    ]);
    expect(actions(calls)).toEqual([
      'build.reconcile',
      'build.start',
      'build.release',
    ]);
    expect(calls.at(-1)).toEqual({
      action: 'build.release',
      claims: [CORE_CLAIM],
      reason: 'Claude Code gave no agent id.',
    });
    expect(result.text).toBe(
      'Started the build plan.\nThe core step did not start: Claude Code gave no agent id.',
    );
  });

  // Only the engine's own spawn sets an agent id, so these tests stop the session the bind refused directly.
  test('stops a session that could not take its step', async ($, on) => {
    const stopped: unknown[] = [];
    on('tool.call', { tool: 'TaskStop' }, (_$, e) => {
      stopped.push(e.task_id);
      return {
        result: {
          message: 'Stopped.',
          task_id: 'agent-1',
          task_type: 'local_agent',
        },
      };
    });

    expect(await stopSession($, 'agent-1')).toBe('arca stopped it');
    expect(stopped).toEqual(['agent-1']);
  });

  test('says so when a session that could not take its step will not stop', async ($, on) => {
    on('tool.call', { tool: 'TaskStop' }, () => ({ deny: 'No such task.' }));

    expect(await stopSession($, 'agent-1')).toBe(
      'it still runs, because arca could not stop it (No such task.)',
    );
  });

  test('offers tickets before the steps start once the ticketing interview is complete', async ($, on) => {
    const submitted: string[] = [];
    on('prompt.submit', (_$, e) => {
      submitted.push(e.text);
      return { text: e.text };
    });
    const { calls, clock } = await startSession($, on, {
      answers: {
        'build.start': {
          text: 'Started the build plan. Claude offers to track the steps as tickets before they start.',
          brief: 'Record each ticket with mcp__wren__build_ticket.',
        },
      },
    });

    const result = await $.command.run(typed('build', 'start'));
    await clock.advance(1);

    expect(result.text).toBe(
      'Started the build plan. Claude offers to track the steps as tickets before they start.',
    );
    expect(submitted[0]).toContain('mcp__wren__build_ticket');
    expect(actions(calls)).toEqual(['build.reconcile', 'build.start']);
  });

  test('sends each /build argument list as its request and refuses one it does not take', async ($, on) => {
    const { calls } = await startSession($, on);

    await $.command.run(typed('build', ''));
    await $.command.run(typed('build', 'skip core Built by hand.'));
    await $.command.run(typed('build', 'auto on'));
    await $.command.run(typed('build', 'address shell'));
    const refused = await $.command.run(typed('build', 'auto maybe'));

    expect(calls.slice(1)).toEqual([
      { action: 'build.continue' },
      { action: 'build.skip', step: 'core', reason: 'Built by hand.' },
      { action: 'build.auto', isOn: true },
      { action: 'build.address', step: 'shell' },
    ]);
    expect(refused.text).toContain('Usage: /build');
  });

  test('hands a report to the orchestrator as the model gave it', async ($, on) => {
    const { calls } = await startSession($, on);

    await $.tool.call({
      tool: 'mcp__wren__build_report',
      step: 'core',
      outcome: 'shipped',
      pullRequest: 'https://github.com/org/repo/pull/1',
      summary: 'Built.',
    });

    expect(calls.at(-1)).toEqual({
      action: 'build.report',
      step: 'core',
      report: {
        outcome: 'shipped',
        pullRequest: 'https://github.com/org/repo/pull/1',
        summary: 'Built.',
      },
    });
  });

  test('fails the step of a build session that ends without a report', async ($, on) => {
    on('turn.complete', (_$, e) => ({ text: e.answer }));
    const { calls } = await startSession($, on, {
      agents: [{ id: 'agent-builder', type: 'wren:builder' }],
    });

    await endTurn($, 'agent-builder');

    expect(calls.at(-1)).toEqual({
      action: 'build.ended',
      agentId: 'agent-builder',
    });
  });

  test('runs nothing when a session that is no builder ends', async ($, on) => {
    on('turn.complete', (_$, e) => ({ text: e.answer }));
    const { calls } = await startSession($, on, {
      agents: [{ id: 'agent-explore', type: 'Explore' }],
    });

    await endTurn($, 'agent-explore');
    await endTurn($, 'agent-gone');

    expect(actions(calls)).toEqual(['build.reconcile']);
  });

  test('lets the build spawn once the ticket offer is answered, one spawn at a time', async ($, on) => {
    const log: string[] = [];
    on('agent.spawn', (_$, e) => {
      log.push(`spawn ${e.description}`);
      return { model: 'opus' };
    });
    await startSession($, on, {
      answers: { 'build.run': { text: '', claims: [CORE_CLAIM] } },
      log,
    });

    await Promise.all([
      $.tool.call({ tool: 'mcp__wren__build_run' }),
      $.tool.call({ tool: 'mcp__wren__build_run' }),
    ]);

    expect(log.slice(1)).toEqual([
      'build.run',
      'spawn Build core',
      'build.release',
      'build.run',
      'spawn Build core',
      'build.release',
    ]);
  });

  test('refuses to run a build the orchestrator refuses', async ($, on) => {
    await startSession($, on, {
      answers: {
        'build.run': {
          isOk: false,
          text: 'The build has not started. Run /build start first.',
        },
      },
    });

    const result = await $.tool.call({ tool: 'mcp__wren__build_run' });

    expect(result.deny).toBe(
      'The build has not started. Run /build start first.',
    );
  });

  test('ticks without a process while the build has nothing to watch', async ($, on) => {
    const { calls, clock } = await startSession($, on);

    await clock.advance(SYNC_INTERVAL_MS * 3);

    expect(actions(calls)).toEqual(['build.reconcile']);
  });

  test('ticks once the build watches a pull request, and toasts what changed', async ($, on) => {
    const toasts: string[] = [];
    on('ui.toast', (_$, e) => {
      toasts.push(e.text);
      return { value: undefined };
    });
    const { calls, clock } = await startSession($, on, {
      answers: {
        'build.reconcile': { text: '', isWatching: true },
        'build.tick': { text: 'The core step is complete.' },
      },
    });

    await clock.advance(SYNC_INTERVAL_MS);
    await clock.advance(SYNC_INTERVAL_MS);

    expect(actions(calls)).toEqual(['build.reconcile', 'build.tick']);
    expect(toasts).toEqual(['The core step is complete.']);
  });
});
