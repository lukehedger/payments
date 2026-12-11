import type { On } from 'claude-code';
import { describe, type Engine, expect, mock, test } from 'claude-code/testing';

type CliAnswer = {
  readonly exitCode: number;
  readonly stdout?: string;
  readonly stderr?: string;
};

const DISPLAY = JSON.stringify({
  band: 'arca interviews 1/4 · domain complete · architecture 2/9 · ticketing not started · sdlc not started',
  pane: '## Interviews (greenfield)',
});

const RUNNABLE = JSON.stringify([
  {
    step: 'core',
    description: 'Build core',
    prompt: 'Step: core (Build core), attempt 1.',
  },
]);

const typed = (command: string, args: string) => ({
  command,
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 120 },
});

/** Answers the orchestrator CLI by its arguments, as the store would, and records each call. */
const answerCli = (
  on: On,
  answers: Readonly<Record<string, CliAnswer>> = {},
): string[] => {
  const calls: string[] = [];
  on('process.run', (_$, e) => {
    const [, script = '', ...args] = e.argv;
    const isCli = script.endsWith('/scripts/arca.ts');
    if (isCli) calls.push(args.join(' '));
    const key = args.slice(0, 2).join(' ');
    const answer = isCli
      ? (answers[key] ??
        (key === 'display'
          ? { exitCode: 0, stdout: DISPLAY }
          : { exitCode: 0, stdout: 'ok' }))
      : { exitCode: 0 };
    return {
      value: {
        exitCode: answer.exitCode,
        isStderrTruncated: false,
        isStdoutTruncated: false,
        stderr: answer.stderr ?? '',
        stdout: answer.stdout ?? '',
      },
    };
  });
  return calls;
};

/** Stands for the engine beneath the session start, recording what the mod registers. */
const answerSession = (
  on: On,
): {
  readonly commands: string[];
  readonly tools: string[];
  readonly agents: string[];
} => {
  const registered = {
    commands: [] as string[],
    tools: [] as string[],
    agents: [] as string[],
  };
  on('session.start', (_$, e) => ({ cwd: e.cwd }));
  on('session.cwd', () => ({ value: '/repo' }));
  on('agent.list', () => ({ value: [] }));
  on('fs.read', () => ({ value: '---\nname: wren\n---\nYou are wren.' }));
  on('command.register', (_$, e) => {
    registered.commands.push(e.name);
    return { value: { command: e.name } };
  });
  on('tool.register', (_$, e) => {
    registered.tools.push(e.name);
    return { value: { tool: `mcp__wren__${e.name}` } };
  });
  on('agent.register', (_$, e) => {
    registered.agents.push(`${e.name} ${e.isolation ?? 'shared'}`);
    return { value: { agent: `wren:${e.name}` } };
  });
  return registered;
};

const startSession = async (
  $: Engine,
  on: On,
  answers: Readonly<Record<string, CliAnswer>> = {},
) => {
  const registered = answerSession(on);
  const calls = answerCli(on, answers);
  const clock = mock.clock(on);
  await $.session.start({
    cwd: '/repo',
    surface: 'terminal',
    isInteractive: true,
  });
  return { registered, calls, clock };
};

describe('the orchestrator mod', () => {
  test('registers its commands, tools and the builder agent, which runs in a worktree', async ($, on) => {
    const { registered, calls } = await startSession($, on);

    expect(registered.commands).toEqual(['interview', 'build', 'arca']);
    expect(registered.tools).toEqual([
      'interview_answer',
      'interview_complete',
      'interview_pause',
      'build_report',
      'build_ticket',
      'build_run',
    ]);
    expect(registered.agents).toEqual(['builder worktree']);
    expect(calls).toEqual(['build reconcile --live ', 'display']);
  });

  test('starts an interview by handing its brief to the model', async ($, on) => {
    const submitted: string[] = [];
    on('prompt.submit', (_$, e) => {
      submitted.push(e.text);
      return { text: e.text };
    });
    const { calls, clock } = await startSession($, on, {
      'interview start': {
        exitCode: 0,
        stdout: 'Conduct the Domain interview.',
      },
    });

    const result = await $.command.run(typed('interview', 'start domain'));
    await clock.advance(1);

    expect(result.text).toBe(
      'The domain interview is in progress. Claude asks its questions next.',
    );
    expect(submitted).toEqual(['Conduct the Domain interview.']);
    expect(calls).toContain('interview start domain');
  });

  test('refuses the build while an interview is incomplete and spawns nothing', async ($, on) => {
    const gate =
      'The build starts once every interview is complete. Still to complete: architecture, ticketing, sdlc.';
    const spawned: string[] = [];
    on('agent.spawn', (_$, e) => {
      spawned.push(e.prompt);
      return { model: 'opus', agentId: 'agent-1' };
    });
    await startSession($, on, { 'build start': { exitCode: 1, stderr: gate } });

    const result = await $.command.run(typed('build', 'start'));

    expect(result.text).toBe(gate);
    expect(spawned).toEqual([]);
  });

  test('spawns a builder for each runnable step', async ($, on) => {
    const spawned: string[] = [];
    // Only the engine sets the agent id, so a spawn answered here starts no session.
    on('agent.spawn', (_$, e) => {
      spawned.push(`${e.description}: ${e.prompt}`);
      return { model: 'opus' };
    });
    const { calls } = await startSession($, on, {
      'build start': {
        exitCode: 0,
        stdout: JSON.stringify({
          message: 'Started the build plan.',
          offerTickets: false,
        }),
      },
      'build runnable': { exitCode: 0, stdout: RUNNABLE },
    });

    const result = await $.command.run(typed('build', 'start'));

    expect(spawned).toEqual([
      'Build core: Step: core (Build core), attempt 1.',
    ]);
    expect(calls.filter((call) => call.startsWith('build started'))).toEqual(
      [],
    );
    expect(result.text).toBe(
      'Started the build plan.\nThe core step did not start: Claude Code gave no agent id.',
    );
  });

  test('offers tickets before the steps start once the ticketing interview is complete', async ($, on) => {
    const submitted: string[] = [];
    on('prompt.submit', (_$, e) => {
      submitted.push(e.text);
      return { text: e.text };
    });
    const { calls, clock } = await startSession($, on, {
      'build start': {
        exitCode: 0,
        stdout: JSON.stringify({
          message: 'Started the build plan.',
          offerTickets: true,
        }),
      },
    });

    const result = await $.command.run(typed('build', 'start'));
    await clock.advance(1);

    expect(result.text).toBe(
      'Started the build plan. Claude offers to track the steps as tickets before they start.',
    );
    expect(submitted[0]).toContain('mcp__wren__build_ticket');
    expect(calls).not.toContain('build runnable');
  });

  test('records an answer and refuses one the orchestrator refuses', async ($, on) => {
    await startSession($, on, {
      'interview answer': {
        exitCode: 1,
        stderr: 'The answer to tracker must be one of github, jira.',
      },
    });

    const result = await $.tool.call({
      tool: 'mcp__wren__interview_answer',
      interview: 'ticketing',
      question: 'tracker',
      answer: 'trello',
    });

    expect(result.deny).toBe(
      'The answer to tracker must be one of github, jira.',
    );
  });

  test('fails the step of a build session that ends without a report', async ($, on) => {
    on('turn.complete', (_$, e) => ({ text: e.answer }));
    const { calls } = await startSession($, on);

    await $.turn.complete({
      answer: 'done',
      durationMs: 1,
      isAborted: false,
      turnId: 't1',
      agentId: 'agent-1',
      reason: 'answer',
    });

    expect(calls).toContain('build ended --agent agent-1');
  });

  test('shows the progress above the prompt', async ($, on) => {
    await startSession($, on);

    const ui = await $.ui.mount({
      plugin: 'wren',
      surface: 'terminal',
      component: 'AbovePrompt',
      props: {
        hasSurvey: false,
        isCollapsed: false,
        isWorking: false,
        maxRows: 4,
        bodyColumns: 120,
        scroll: { offset: 0, bodyRows: 4 },
        view: {},
      },
    });

    expect(
      (await ui.find({ type: 'Text', text: /arca interviews/u }))?.text,
    ).toBe(
      'arca interviews 1/4 · domain complete · architecture 2/9 · ticketing not started · sdlc not started · /arca',
    );
    await ui.unmount();
  });
});
