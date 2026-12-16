import type { AgentInfo, On } from 'claude-code';
import { type Engine, mock } from 'claude-code/testing';

// Stands for the engine and the orchestrator CLI beneath the mod in its tests.

type Response = {
  readonly isOk?: boolean;
  readonly text?: string;
  readonly isWatching?: boolean;
  readonly claims?: readonly unknown[];
  readonly brief?: string;
};

export type Call = { readonly action: string } & Readonly<
  Record<string, unknown>
>;

const DISPLAY = {
  band: 'arca interviews 1/4 · domain complete · architecture 2/9 · ticketing not started · sdlc not started',
  pane: '## Interviews (greenfield)',
};

export const CORE_CLAIM = {
  step: 'core',
  claimId: 'claim-1',
  description: 'Build core',
  prompt: 'Step: core (Build core), attempt 1.',
};

export const SYNC_INTERVAL_MS = 120_000;

export const typed = (command: string, args: string) => ({
  command,
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 120 },
});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const requestOf = (stdin: string | undefined): Call => {
  const value: unknown = JSON.parse(stdin ?? '{}');
  if (!isRecord(value) || typeof value.action !== 'string')
    throw new Error(`The mod sent no action: ${stdin ?? ''}`);
  return { ...value, action: value.action };
};

/** Answers the orchestrator CLI by the action of its request, as the store would, and records each request. */
const answerCli = (
  on: On,
  answers: Readonly<Record<string, Response>> = {},
  calls: Call[] = [],
  log: string[] = [],
): Call[] => {
  on('process.run', (_$, e) => {
    const [, script = ''] = e.argv;
    if (!script.endsWith('/scripts/arca.ts')) {
      return {
        value: {
          exitCode: 0,
          isStderrTruncated: false,
          isStdoutTruncated: false,
          stderr: '',
          stdout: '',
        },
      };
    }
    const request = requestOf(e.init?.stdin);
    calls.push(request);
    log.push(request.action);
    const answer = answers[request.action] ?? {};
    const response = {
      isOk: answer.isOk ?? true,
      text: answer.text ?? 'ok',
      display: DISPLAY,
      isWatching: answer.isWatching ?? false,
      claims: answer.claims ?? [],
      ...(answer.brief === undefined ? {} : { brief: answer.brief }),
    };
    return {
      value: {
        exitCode: response.isOk ? 0 : 1,
        isStderrTruncated: false,
        isStdoutTruncated: false,
        stderr: '',
        stdout: JSON.stringify(response),
      },
    };
  });
  return calls;
};

/** Stands for the engine beneath the session start, recording what the mod registers. */
const answerSession = (
  on: On,
  agents: readonly { readonly id: string; readonly type: string }[] = [],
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
  on('agent.list', () => ({
    value: agents.map((agent): AgentInfo => ({
      ...agent,
      cwd: '/repo',
      description: agent.type,
      hasRow: true,
      kind: 'local_agent',
      label: agent.type,
      startTime: 0,
      status: 'running',
      taskStatus: 'running',
      tokenCount: 0,
      tokenSamples: [],
    })),
  }));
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

type Session = {
  readonly answers?: Readonly<Record<string, Response>>;
  readonly agents?: readonly { readonly id: string; readonly type: string }[];
  readonly log?: string[];
};

export const startSession = async (
  $: Engine,
  on: On,
  session: Session = {},
) => {
  const registered = answerSession(on, session.agents);
  const calls = answerCli(on, session.answers, [], session.log);
  const clock = mock.clock(on);
  await $.session.start({
    cwd: '/repo',
    surface: 'terminal',
    isInteractive: true,
  });
  return { registered, calls, clock };
};

export const actions = (calls: readonly Call[]): readonly string[] =>
  calls.map((call) => call.action);

export const endTurn = ($: Engine, agentId: string) =>
  $.turn.complete({
    answer: 'done',
    durationMs: 1,
    isAborted: false,
    turnId: 't1',
    agentId,
    reason: 'answer',
  });
