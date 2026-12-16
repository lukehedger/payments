import type { EngineInterface } from 'claude-code';
import { BUILDER_DUTIES } from '../orchestrator/builder.ts';
import type { Claim } from '../orchestrator/rpc.ts';
import { type Answer, callArca } from './arca-cli.ts';
import { refreshOriginMain } from './git.ts';
import { isWatching } from './progress.tsx';

// Each build step runs as a background subagent of the builder type, which Claude Code isolates in its own worktree.

export const BUILDER_NAME = 'builder';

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

/** The sessions bound to a step, so the end of any other session runs no process. */
const knownBuilders = new Set<string>();

/** Ends of unknown sessions, which a spawn still in flight may own. Only the latest few can be in flight. */
const endedAgents = new Set<string>();

const ENDED_AGENTS_KEPT = 32;

const rememberEnd = (agentId: string): void => {
  endedAgents.add(agentId);
  for (const oldest of endedAgents) {
    if (endedAgents.size <= ENDED_AGENTS_KEPT) break;
    endedAgents.delete(oldest);
  }
};

/** Knows the builders that outlived a reload of the mod. */
export const recordLiveBuilders = (
  agents: readonly { readonly id: string; readonly type: string }[],
  builder: string,
): void => {
  for (const agent of agents)
    if (agent.type === builder) knownBuilders.add(agent.id);
};

/** The tail of the spawns in flight. A second spawn waits for it, so it sees the steps the first one claimed. */
let spawning: Promise<unknown> = Promise.resolve();

const oneAtATime = <Value>(work: () => Promise<Value>): Promise<Value> => {
  const turn = spawning.then(work);
  spawning = turn.catch(() => undefined);
  return turn;
};

/** Fails the step of a build session that ended without a report. */
export async function recordAgentEnd(
  $: EngineInterface,
  agentId: string,
  builder: string,
): Promise<void> {
  if (knownBuilders.delete(agentId)) {
    await callArca($, { action: 'build.ended', agentId });
    return;
  }
  const agent = (await $.agent.list()).find(
    (candidate) => candidate.id === agentId,
  );
  // A listed session of another type is never a builder. An unlisted one may be a builder whose spawn has not bound it.
  if (agent === undefined || agent.type === builder) rememberEnd(agentId);
}

/** Stops a session that holds no step, since the orchestrator refuses its report. Answers what happened to it. */
export async function stopSession(
  $: { readonly tool: Pick<EngineInterface['tool'], 'call'> },
  agentId: string,
): Promise<string> {
  const stopped = await $.tool
    .call({ tool: 'TaskStop', task_id: agentId })
    .catch((error: unknown) => ({
      deny: error instanceof Error ? error.message : 'unknown error',
    }));
  return stopped.deny === undefined
    ? 'arca stopped it'
    : `it still runs, because arca could not stop it (${stopped.deny})`;
}

async function startClaim(
  $: EngineInterface,
  builder: string,
  claim: Claim,
): Promise<string> {
  const spawned = await $.agent.spawn({
    subagentType: builder,
    prompt: claim.prompt,
    description: claim.description,
  });
  if (spawned.deny !== undefined || spawned.agentId === undefined) {
    const reason = spawned.deny ?? 'Claude Code gave no agent id.';
    await callArca($, { action: 'build.release', claims: [claim], reason });
    return `The ${claim.step} step did not start: ${reason}`;
  }
  const started = await callArca($, {
    action: 'build.started',
    step: claim.step,
    claimId: claim.claimId,
    agentId: spawned.agentId,
  });
  if (!started.isOk) {
    const stopped = await stopSession($, spawned.agentId);
    return `The ${claim.step} step's session ${spawned.agentId} could not take the step, so ${stopped}: ${started.text}`;
  }
  if (endedAgents.delete(spawned.agentId)) {
    const ended = await callArca($, {
      action: 'build.ended',
      agentId: spawned.agentId,
    });
    return `The ${claim.step} step's session ${spawned.agentId} ended as it started. ${ended.text}`;
  }
  knownBuilders.add(spawned.agentId);
  return `Started the ${claim.step} step in session ${spawned.agentId}.`;
}

/** Spawns a session for each claim the orchestrator answered with, and gives every claim back when none can start. */
async function spawnClaims(
  $: EngineInterface,
  builder: string,
  answer: Answer,
): Promise<string> {
  const lines = answer.text === '' ? [] : [answer.text];
  if (answer.claims.length === 0) return lines.join('\n');
  const refusal = await refreshOriginMain($, $.plugin.root);
  if (refusal !== undefined) {
    await callArca($, {
      action: 'build.release',
      claims: [...answer.claims],
      reason: refusal,
    });
    return [...lines, `${refusal} No step started.`].join('\n');
  }
  for (const claim of answer.claims)
    lines.push(await startClaim($, builder, claim));
  return lines.join('\n');
}

/** Asks the orchestrator, then starts a session for each step it claimed, one call at a time. */
export function runAndSpawn(
  $: EngineInterface,
  builder: string,
  ask: () => Promise<Answer>,
): Promise<{ readonly answer: Answer; readonly text: string }> {
  return oneAtATime(async () => {
    const answer = await ask();
    return { answer, text: await spawnClaims($, builder, answer) };
  });
}

/** The periodic tick runs no process unless the last answer named work for it, such as a step auto-advance can start. */
export async function tickBuild(
  $: EngineInterface,
  builder: string,
): Promise<void> {
  if (!(await isWatching($))) return;
  const { text } = await runAndSpawn($, builder, () =>
    callArca($, { action: 'build.tick' }),
  );
  if (text !== '') $.ui.toast(text);
}
