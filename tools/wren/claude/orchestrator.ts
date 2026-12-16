import type {
  CommandSpec,
  EngineInterface,
  HookFailure,
  On,
  ToolSpec,
} from 'claude-code';
import type { RpcAction } from '../orchestrator/rpc.ts';
import { type Answer, callArca, callArcaWith } from './arca-cli.ts';
import {
  BUILDER_NAME,
  recordAgentEnd,
  recordLiveBuilders,
  registerBuilder,
  runAndSpawn,
  tickBuild,
} from './build-runner.ts';
import { PROGRESS_PANE, registerProgress } from './progress.tsx';

// The arca orchestrator: slash commands for the person, tools for the model and a build that runs as wren sessions.

const SYNC_INTERVAL_MS = 120_000;

const INTERVIEW_USAGE =
  'Usage: /interview <start|resume|pause|redo> <domain|architecture|ticketing|sdlc|migration>';

const BUILD_ARGUMENTS =
  '[start | retry <step> | address <step> | redo <step> | skip <step> <reason> | merged <step> | auto <on|off>]';

const BUILD_USAGE = `Usage: /build ${BUILD_ARGUMENTS}`;

const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'interview',
    description: 'Start, resume, pause or redo an arca interview',
    argumentHint: '<start|resume|pause|redo> <interview>',
  },
  {
    name: 'build',
    description: 'Start or continue the arca build plan',
    argumentHint: BUILD_ARGUMENTS,
  },
  {
    name: 'arca',
    description: 'Show the progress of the arca interviews and build plan',
  },
];

const text = (description: string) => ({ type: 'string', description });

const TOOLS: readonly ToolSpec[] = [
  {
    name: 'interview_answer',
    description:
      'Records the answer the user confirmed to one question of an arca interview, and returns the next question.',
    inputSchema: {
      type: 'object',
      properties: {
        interview: text('The interview id'),
        question: text('The question id'),
        answer: text('The confirmed answer'),
      },
      required: ['interview', 'question', 'answer'],
    },
    isDeferred: false,
  },
  {
    name: 'interview_complete',
    description:
      'Completes an arca interview once its outputs are written in this checkout. Refuses while an output is missing or holds a placeholder.',
    inputSchema: {
      type: 'object',
      properties: { interview: text('The interview id') },
      required: ['interview'],
    },
    isDeferred: false,
  },
  {
    name: 'interview_pause',
    description:
      'Pauses an arca interview when the user wants to stop. It resumes at its next unanswered question.',
    inputSchema: {
      type: 'object',
      properties: { interview: text('The interview id') },
      required: ['interview'],
    },
    isDeferred: false,
  },
  {
    name: 'build_report',
    description:
      'Reports the end of an arca build step: "shipped" with the pull request URL, or "blocked" with the reason.',
    inputSchema: {
      type: 'object',
      properties: {
        step: text('The step id'),
        outcome: { type: 'string', enum: ['shipped', 'blocked'] },
        pullRequest: text('The pull request URL, when shipped'),
        summary: text('Two sentences or fewer on what the step built'),
        reason: text('Why the step cannot finish, when blocked'),
      },
      required: ['step', 'outcome'],
    },
  },
  {
    name: 'build_ticket',
    description:
      'Records the ticket that tracks an arca build step, so its session references it.',
    inputSchema: {
      type: 'object',
      properties: {
        step: text('The step id'),
        ticket: text('The ticket id or URL'),
      },
      required: ['step', 'ticket'],
    },
  },
  {
    name: 'build_run',
    description:
      'Starts a wren session for every arca build step whose dependencies and interviews are complete.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const builderType = ($: EngineInterface): string =>
  `${$.plugin.name}:${BUILDER_NAME}`;

/** The directory a call runs in: a subagent's own worktree, else the session's. */
const callDirectory = async (
  $: EngineInterface,
  agentId: string | undefined,
): Promise<string> => {
  const agent =
    agentId === undefined
      ? undefined
      : (await $.agent.list()).find((candidate) => candidate.id === agentId);
  return agent?.cwd ?? (await $.session.cwd());
};

/** A command's own turn holds the session, so the prompt goes once the command has answered. */
const submitLater = ($: EngineInterface, prompt: string): void => {
  $.clock.after(0, () => {
    $.prompt
      .submit({ text: prompt })
      .catch((error: unknown) =>
        $.ui.log(
          `arca could not hand the brief to Claude: ${error instanceof Error ? error.message : 'unknown error'}`,
        ),
      );
  });
};

const words = (args: string): readonly string[] =>
  args
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== '');

/** Hands the brief to the model once the command has answered, and answers with the message. */
const briefLater = ($: EngineInterface, answer: Answer): string => {
  if (answer.isOk && answer.brief !== undefined) submitLater($, answer.brief);
  return answer.text;
};

const interviewCommand = async (
  $: EngineInterface,
  args: string,
): Promise<string> => {
  const [change = '', interview = ''] = words(args);
  if (!['start', 'resume', 'pause', 'redo'].includes(change))
    return INTERVIEW_USAGE;
  return briefLater(
    $,
    await callArcaWith($, 'interview.change', { change, interview }),
  );
};

type BuildRequest = {
  readonly action: RpcAction;
  readonly body: Readonly<Record<string, unknown>>;
};

/** The request for each `/build` argument list, or undefined for one it does not take. The CLI checks the step. */
const buildRequest = (args: string): BuildRequest | undefined => {
  const [action = '', step = '', ...rest] = words(args);
  switch (action) {
    case '':
      return { action: 'build.continue', body: {} };
    case 'start':
      return { action: 'build.start', body: {} };
    case 'auto':
      return step === 'on' || step === 'off'
        ? { action: 'build.auto', body: { isOn: step === 'on' } }
        : undefined;
    case 'skip':
      return { action: 'build.skip', body: { step, reason: rest.join(' ') } };
    case 'retry':
    case 'address':
    case 'redo':
    case 'merged':
      return { action: `build.${action}`, body: { step } };
    default:
      return undefined;
  }
};

const buildCommand = async (
  $: EngineInterface,
  args: string,
): Promise<string> => {
  const request = buildRequest(args);
  if (request === undefined) return BUILD_USAGE;
  const { answer, text } = await runAndSpawn($, builderType($), () =>
    callArcaWith($, request.action, request.body),
  );
  briefLater($, answer);
  return text;
};

/** The fields of a tool's input that its request reads. */
const pick = (
  input: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(keys.map((key) => [key, input[key]]));

type ToolAnswer = { readonly result: string } | { readonly deny: string };

const toolAnswer = (answer: Answer): ToolAnswer =>
  answer.isOk ? { result: answer.text } : { deny: answer.text };

const startSession = async ($: EngineInterface): Promise<void> => {
  await Promise.allSettled([
    ...COMMANDS.map((command) => $.command.register(command)),
    ...TOOLS.map((tool) => $.tool.register(tool)),
    registerBuilder($),
  ]);
  // Background sessions end with the process, so a step that was running when it stopped has lost its session.
  const agents = await $.agent.list();
  recordLiveBuilders(agents, builderType($));
  await callArca($, {
    action: 'build.reconcile',
    liveAgentIds: agents.map((agent) => agent.id),
  });
  $.clock.every(SYNC_INTERVAL_MS, () => {
    tickBuild($, builderType($)).catch((error: unknown) =>
      $.ui.log(
        `arca could not continue the build: ${error instanceof Error ? error.message : 'unknown error'}`,
      ),
    );
  });
};

const failureOf = (failure: HookFailure): string =>
  failure.kind === 'timeout'
    ? 'it ran out of time'
    : (failure.message ?? 'it threw');

const toolFailure = (
  _$: EngineInterface,
  _e: unknown,
  next: { readonly error: HookFailure },
) => ({
  deny: `The arca orchestrator could not answer: ${failureOf(next.error)}`,
});

const commandFailure = (
  _$: EngineInterface,
  _e: unknown,
  next: { readonly error: HookFailure },
) => ({
  text: `The arca orchestrator could not answer: ${failureOf(next.error)}`,
});

export const registerOrchestrator = (on: On): void => {
  registerProgress(on);

  on('session.start', async ($, e, next) => {
    await startSession($).catch((error: unknown) =>
      $.ui.log(
        `arca could not start: ${error instanceof Error ? error.message : 'unknown error'}`,
      ),
    );
    return next(e);
  });

  on('agent.offer', ($, e, next) =>
    e.agent === builderType($) ? { isOffered: false } : next(e),
  );

  on('command.run', { command: 'interview' }, async ($, e) => ({
    text: await interviewCommand($, e.args),
  })).catch(commandFailure);

  on('command.run', { command: 'build' }, async ($, e) => ({
    text: await buildCommand($, e.args),
  })).catch(commandFailure);

  on('command.run', { command: 'arca' }, async ($) => {
    await callArca($, { action: 'display' });
    const opened = await $.ui.open({ id: PROGRESS_PANE, title: 'arca' });
    return {
      text: opened.isPlaced
        ? 'Opened the arca progress pane.'
        : 'This surface shows no panes. The band above the prompt shows the progress.',
    };
  }).catch(commandFailure);

  on('tool.call', { tool: 'mcp__wren__interview_answer' }, async ($, e) =>
    toolAnswer(
      await callArcaWith(
        $,
        'interview.answer',
        pick({ ...e }, ['interview', 'question', 'answer']),
      ),
    ),
  ).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__interview_complete' }, async ($, e) =>
    toolAnswer(
      await callArcaWith($, 'interview.complete', {
        ...pick({ ...e }, ['interview']),
        cwd: await callDirectory($, e.agentId),
      }),
    ),
  ).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__interview_pause' }, async ($, e) =>
    toolAnswer(
      await callArcaWith($, 'interview.change', {
        ...pick({ ...e }, ['interview']),
        change: 'pause',
      }),
    ),
  ).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__build_report' }, async ($, e) => {
    const input: Readonly<Record<string, unknown>> = { ...e };
    return toolAnswer(
      await callArcaWith($, 'build.report', {
        step: input.step,
        report: pick(input, ['outcome', 'pullRequest', 'summary', 'reason']),
      }),
    );
  }).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__build_ticket' }, async ($, e) =>
    toolAnswer(
      await callArcaWith($, 'build.ticket', pick({ ...e }, ['step', 'ticket'])),
    ),
  ).catch(toolFailure);

  // The ticket offer holds the build's sessions back, so the model's answer to it lets them spawn.
  on('tool.call', { tool: 'mcp__wren__build_run' }, async ($) => {
    const { answer, text } = await runAndSpawn($, builderType($), () =>
      callArca($, { action: 'build.run' }),
    );
    return answer.isOk ? { result: text } : { deny: text };
  }).catch(toolFailure);

  // A build session that ends while its step still runs never reported, so its step fails.
  on('turn.complete', async ($, e, next) => {
    const completed = await next(e);
    if (e.agentId !== undefined) {
      await recordAgentEnd($, e.agentId, builderType($)).catch(
        (error: unknown) =>
          $.ui.log(
            `arca could not record the end of session ${e.agentId}: ${error instanceof Error ? error.message : 'unknown error'}`,
          ),
      );
    }
    return completed;
  });
};
