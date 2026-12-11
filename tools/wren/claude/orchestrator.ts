import type {
  CommandSpec,
  EngineInterface,
  HookFailure,
  On,
  ToolSpec,
} from 'claude-code';
import { ticketOffer } from '../orchestrator/brief.ts';
import { argumentOf, parseBuildStart, runArca } from './arca-cli.ts';
import {
  BUILDER_NAME,
  continueBuild,
  registerBuilder,
  spawnRunnable,
} from './build-runner.ts';
import {
  PROGRESS_PANE,
  refreshDisplay,
  registerProgress,
} from './progress.tsx';

// The arca orchestrator: slash commands for the person, tools for the model and a build that runs as wren sessions.

const SYNC_INTERVAL_MS = 120_000;

const INTERVIEW_USAGE =
  'Usage: /interview <start|resume|pause|redo> <domain|architecture|ticketing|sdlc|migration>';

const BUILD_USAGE = 'Usage: /build [start | retry <step> | merged <step>]';

const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'interview',
    description: 'Start, resume, pause or redo an arca interview',
    argumentHint: '<start|resume|pause|redo> <interview>',
  },
  {
    name: 'build',
    description: 'Start or continue the arca build plan',
    argumentHint: '[start | retry <step> | merged <step>]',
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
      'Starts a wren session for every arca build step whose dependencies are complete.',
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

const interviewCommand = async (
  $: EngineInterface,
  args: string,
): Promise<string> => {
  const [action = '', id = ''] = words(args);
  if (!['start', 'resume', 'pause', 'redo'].includes(action))
    return INTERVIEW_USAGE;
  const ran = await runArca($, ['interview', action, id]);
  await refreshDisplay($);
  if (!ran.isOk || action === 'pause') return ran.text;
  submitLater($, ran.text);
  return `The ${id} interview is in progress. Claude asks its questions next.`;
};

const buildCommand = async (
  $: EngineInterface,
  args: string,
): Promise<string> => {
  const [action = '', step = ''] = words(args);
  if (action === '') return continueBuild($, builderType($));
  if (action === 'retry' || action === 'merged') {
    const ran = await runArca($, ['build', action, step]);
    return ran.isOk
      ? `${ran.text}\n${await spawnRunnable($, builderType($))}`
      : ran.text;
  }
  if (action !== 'start') return BUILD_USAGE;
  const ran = await runArca($, ['build', 'start']);
  await refreshDisplay($);
  const started = ran.isOk ? parseBuildStart(ran.text) : undefined;
  if (started === undefined) return ran.text;
  if (!started.offerTickets)
    return `${started.message}\n${await spawnRunnable($, builderType($))}`;
  submitLater($, ticketOffer(started.message));
  return `${started.message} Claude offers to track the steps as tickets before they start.`;
};

type ToolAnswer = { readonly result: string } | { readonly deny: string };

const answered = async (
  $: EngineInterface,
  args: readonly string[],
): Promise<ToolAnswer> => {
  const ran = await runArca($, args);
  await refreshDisplay($);
  return ran.isOk ? { result: ran.text } : { deny: ran.text };
};

const reportArgs = (
  input: Readonly<Record<string, unknown>>,
): readonly string[] => {
  const step = argumentOf(input, 'step');
  return argumentOf(input, 'outcome') === 'shipped'
    ? [
        'build',
        'report',
        step,
        '--outcome',
        'shipped',
        '--pull-request',
        argumentOf(input, 'pullRequest'),
        '--summary',
        argumentOf(input, 'summary'),
      ]
    : [
        'build',
        'report',
        step,
        '--outcome',
        'blocked',
        '--reason',
        argumentOf(input, 'reason'),
      ];
};

const startSession = async ($: EngineInterface): Promise<void> => {
  await Promise.allSettled([
    ...COMMANDS.map((command) => $.command.register(command)),
    ...TOOLS.map((tool) => $.tool.register(tool)),
    registerBuilder($),
  ]);
  // Background sessions end with the process, so a step that was running when it stopped has lost its session.
  const live = (await $.agent.list()).map((agent) => agent.id);
  await runArca($, ['build', 'reconcile', '--live', live.join(',')]);
  await refreshDisplay($);
  $.clock.every(SYNC_INTERVAL_MS, () => {
    continueBuild($, builderType($)).catch((error: unknown) =>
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

  on('command.run', { command: 'build' }, async ($, e) => {
    const answer = await buildCommand($, e.args);
    await refreshDisplay($);
    return { text: answer };
  }).catch(commandFailure);

  on('command.run', { command: 'arca' }, async ($) => {
    await refreshDisplay($);
    const opened = await $.ui.open({ id: PROGRESS_PANE, title: 'arca' });
    return {
      text: opened.isPlaced
        ? 'Opened the arca progress pane.'
        : 'This surface shows no panes. The band above the prompt shows the progress.',
    };
  }).catch(commandFailure);

  on('tool.call', { tool: 'mcp__wren__interview_answer' }, ($, e) => {
    const input: Readonly<Record<string, unknown>> = { ...e };
    return answered($, [
      'interview',
      'answer',
      argumentOf(input, 'interview'),
      argumentOf(input, 'question'),
      '--answer',
      argumentOf(input, 'answer'),
    ]);
  }).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__interview_complete' }, async ($, e) => {
    const input: Readonly<Record<string, unknown>> = { ...e };
    return answered($, [
      'interview',
      'complete',
      argumentOf(input, 'interview'),
      '--cwd',
      await callDirectory($, e.agentId),
    ]);
  }).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__interview_pause' }, ($, e) => {
    const input: Readonly<Record<string, unknown>> = { ...e };
    return answered($, ['interview', 'pause', argumentOf(input, 'interview')]);
  }).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__build_report' }, ($, e) =>
    answered($, reportArgs({ ...e })),
  ).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__build_ticket' }, ($, e) => {
    const input: Readonly<Record<string, unknown>> = { ...e };
    return answered($, [
      'build',
      'ticket',
      argumentOf(input, 'step'),
      '--ticket',
      argumentOf(input, 'ticket'),
    ]);
  }).catch(toolFailure);

  on('tool.call', { tool: 'mcp__wren__build_run' }, async ($) => ({
    result: await spawnRunnable($, builderType($)),
  })).catch(toolFailure);

  // A build session that ends while its step still runs never reported, so its step fails.
  on('turn.complete', async ($, e, next) => {
    const completed = await next(e);
    if (e.agentId !== undefined) {
      await runArca($, ['build', 'ended', '--agent', e.agentId]);
      await refreshDisplay($);
    }
    return completed;
  });
};
