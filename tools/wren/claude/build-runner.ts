import type { EngineInterface } from 'claude-code';
import { BUILDER_DUTIES } from '../orchestrator/builder.ts';
import { parseRunnable, runArca } from './arca-cli.ts';
import { refreshDisplay } from './progress.tsx';

// Each build step runs as a background subagent of the builder type, which Claude Code isolates in its own worktree.

export const BUILDER_NAME = 'builder';

const GIT_TIMEOUT_MS = 60_000;

/** The project's own wren agent, with the duties of a build session after it. */
export async function registerBuilder($: EngineInterface): Promise<string> {
  const definition = await $.fs
    .read(`${$.plugin.root}/../../.claude/agents/wren.md`)
    .catch(() => '');
  const persona = definition.replace(/^---\n[\s\S]*?\n---\n/u, '').trim();
  const { agent } = await $.agent.register({
    name: BUILDER_NAME,
    description:
      'Runs one step of the arca build plan in its own worktree. Only /build starts it.',
    prompt: [persona, BUILDER_DUTIES]
      .filter((part) => part !== '')
      .join('\n\n'),
    model: 'opus',
    effort: 'high',
    isolation: 'worktree',
    background: true,
  });
  return agent;
}

/** Claude Code may branch a worktree from a stale origin/main, so each spawn fetches it first. */
async function refreshOriginMain(
  $: EngineInterface,
): Promise<string | undefined> {
  const fetched = await $.process.run(
    ['git', '-C', $.plugin.root, 'fetch', 'origin', 'main'],
    {
      timeoutMs: GIT_TIMEOUT_MS,
    },
  );
  return fetched.exitCode === 0
    ? undefined
    : `The fetch of origin/main failed: ${fetched.stderr.trim()}`;
}

/** Starts a session for every step whose dependencies are complete, and names each one it started. */
export async function spawnRunnable(
  $: EngineInterface,
  builder: string,
): Promise<string> {
  const listed = await runArca($, ['build', 'runnable']);
  if (!listed.isOk) return listed.text;
  const steps = parseRunnable(listed.text);
  if (steps.length === 0) return 'No step can start yet.';
  const refusal = await refreshOriginMain($);
  if (refusal !== undefined) return `${refusal} No step started.`;
  const lines: string[] = [];
  for (const step of steps) {
    const spawned = await $.agent.spawn({
      subagentType: builder,
      prompt: step.prompt,
      description: step.description,
    });
    if (spawned.deny !== undefined || spawned.agentId === undefined) {
      lines.push(
        `The ${step.step} step did not start: ${spawned.deny ?? 'Claude Code gave no agent id.'}`,
      );
      continue;
    }
    const started = await runArca($, [
      'build',
      'started',
      step.step,
      '--agent',
      spawned.agentId,
    ]);
    lines.push(
      started.isOk
        ? `Started the ${step.step} step in session ${spawned.agentId}.`
        : started.text,
    );
  }
  await refreshDisplay($);
  return lines.join('\n');
}

/** Completes the steps whose pull requests merged, then starts the steps that waited on them. */
export async function continueBuild(
  $: EngineInterface,
  builder: string,
): Promise<string> {
  const synced = await runArca($, ['build', 'sync']);
  const spawned = await spawnRunnable($, builder);
  return `${synced.text}\n${spawned}`;
}
