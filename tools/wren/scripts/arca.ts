// The orchestrator CLI. The Claude Code mod runs it for every command, tool and tick: it writes one JSON request
// (orchestrator/rpc.ts) to stdin and reads one JSON response from stdout, which carries the display too.
// Usage: echo '{"action":"display"}' | bun tools/wren/scripts/arca.ts
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { hasBlocks } from '../orchestrator/blocks.ts';
import {
  type BuildDeps,
  continueBuild,
  type PullRequestView,
  recordTicket,
  runBuild,
  showDisplay,
  startBuild,
  tickBuild,
  watchesBuild,
} from '../orchestrator/build-commands.ts';
import {
  address,
  confirmMerge,
  redo,
  retry,
  setAutoAdvance,
  skip,
} from '../orchestrator/build-recovery.ts';
import {
  markStarted,
  recordReport,
  recordSessionEnd,
  reconcile,
  releaseClaims,
} from '../orchestrator/build-sessions.ts';
import {
  type CheckScript,
  changeInterview,
  finishInterview,
  type InterviewDeps,
  recordAnswer,
  type ScriptRun,
} from '../orchestrator/interview-commands.ts';
import { locate } from '../orchestrator/locate.ts';
import { PROJECT_KIND } from '../orchestrator/project.ts';
import { refusal, type Result } from '../orchestrator/result.ts';
import {
  type ParsedRequest,
  PULL_REQUEST_URL,
  RPC_REQUEST_SCHEMA,
  type RpcResponse,
} from '../orchestrator/rpc.ts';
import { applyStateMode } from '../orchestrator/state-mode.ts';
import { openStore, type Store } from '../orchestrator/store.ts';

const PROJECT_ROOT = resolve(import.meta.dirname, '../../..');

const run = (
  command: readonly string[],
  cwd: string,
): { readonly exitCode: number; readonly stdout: string } => {
  const result = Bun.spawnSync([...command], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { exitCode: result.exitCode, stdout: result.stdout.toString().trim() };
};

const runScript = async (
  root: string,
  script: CheckScript,
): Promise<ScriptRun> => {
  const child = Bun.spawn([process.execPath, 'run', script], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, output: `${stdout}${stderr}` };
};

const fetchMain = async (): Promise<boolean> =>
  run(['git', 'fetch', '--quiet', 'origin', 'main'], PROJECT_ROOT).exitCode ===
  0;

/** `origin/main:./path` names the path relative to the directory Git runs in. The text stays untrimmed, so its hash matches the file's. */
const readMainAt = async (
  root: string,
  path: string,
): Promise<string | undefined> => {
  const shown = Bun.spawnSync(['git', 'show', `origin/main:./${path}`], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return shown.exitCode === 0 ? shown.stdout.toString() : undefined;
};

const SPACE = '[[:space:]]*';

const STATE_MARKER = `^${SPACE}(<!--|//|#)${SPACE}if: (event-sourcing|crud)${SPACE}(-->)?${SPACE}$`;

/** Git greps for candidates, and the block parser confirms each one in its own file syntax. */
const stateBlocksOnMain = async (): Promise<readonly string[]> => {
  const found = run(
    ['git', 'grep', '-l', '-E', STATE_MARKER, 'origin/main', '--', '.'],
    PROJECT_ROOT,
  );
  const paths = found.stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.slice('origin/main:'.length));
  const blocks = await Promise.all(
    paths.map(async (path) => {
      const text = await readMainAt(PROJECT_ROOT, path);
      return text !== undefined && hasBlocks(path, text) ? [path] : [];
    }),
  );
  return blocks.flat();
};

const PULL_REQUEST_STATES = {
  OPEN: 'open',
  MERGED: 'merged',
  CLOSED: 'closed',
} as const;

const pullRequestViewSchema = z.object({
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
  headRefName: z.string(),
  isCrossRepository: z.boolean(),
  // A fork that was deleted leaves no head repository.
  headRepository: z
    .object({ nameWithOwner: z.string().regex(/^[\w.-]+\/[\w.-]+$/u) })
    .nullable(),
});

/** Where git fetches the head branch and pushes to: origin, or the fork on the pull request's host. */
const remoteOf = (
  url: string,
  view: z.infer<typeof pullRequestViewSchema>,
): string | undefined => {
  if (!view.isCrossRepository) return 'origin';
  if (view.headRepository === null) return undefined;
  return `https://${new URL(url).host}/${view.headRepository.nameWithOwner}.git`;
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Only a pull request URL reaches gh, after `--`, so no value reads as an option. */
const viewPullRequest = async (
  url: string,
): Promise<PullRequestView | undefined> => {
  if (!PULL_REQUEST_URL.test(url)) return undefined;
  const viewed = run(
    [
      'gh',
      'pr',
      'view',
      '--json',
      'state,headRefName,isCrossRepository,headRepository',
      '--',
      url,
    ],
    PROJECT_ROOT,
  );
  if (viewed.exitCode !== 0) return undefined;
  const parsed = pullRequestViewSchema.safeParse(parseJson(viewed.stdout));
  if (!parsed.success) return undefined;
  const remote = remoteOf(url, parsed.data);
  return {
    state: PULL_REQUEST_STATES[parsed.data.state],
    branch: parsed.data.headRefName,
    ...(remote === undefined ? {} : { remote }),
  };
};

type Deps = InterviewDeps & BuildDeps;

const perform = (
  deps: Deps,
  request: ParsedRequest,
): Result | Promise<Result> => {
  switch (request.action) {
    case 'display':
      return { exitCode: 0, text: '' };
    case 'interview.change':
      return changeInterview(deps, request.change, request.interview);
    case 'interview.answer':
      return recordAnswer(
        deps,
        request.interview,
        request.question,
        request.answer,
      );
    case 'interview.complete':
      return finishInterview(deps, request.interview, request.cwd);
    case 'build.start':
      return startBuild(deps);
    case 'build.run':
      return runBuild(deps);
    case 'build.continue':
      return continueBuild(deps);
    case 'build.tick':
      return tickBuild(deps);
    case 'build.started':
      return markStarted(
        deps.store,
        request.step,
        request.claimId,
        request.agentId,
      );
    case 'build.release':
      return releaseClaims(deps.store, request.claims, request.reason);
    case 'build.report':
      return recordReport(deps.store, request.step, request.report);
    case 'build.ended':
      return recordSessionEnd(deps.store, request.agentId);
    case 'build.reconcile':
      return reconcile(deps, request.liveAgentIds);
    case 'build.merged':
      return confirmMerge(deps, request.step);
    case 'build.retry':
      return retry(deps, request.step);
    case 'build.redo':
      return redo(deps, request.step);
    case 'build.skip':
      return skip(deps, request.step, request.reason);
    case 'build.address':
      return address(deps, request.step);
    case 'build.auto':
      return setAutoAdvance(deps, request.isOn);
    case 'build.ticket':
      return recordTicket(deps.store, request.step, request.ticket);
    default: {
      const unhandled: never = request;
      throw new Error(`Unhandled request ${JSON.stringify(unhandled)}`);
    }
  }
};

const location = locate(PROJECT_ROOT);

const depsFor = (store: Store): Deps => ({
  store,
  kind: PROJECT_KIND,
  projectRootOf: location.projectRootOf,
  isLinkedWorktree: location.isLinkedWorktree,
  readFile: (path: string) => readFile(path, 'utf8').catch(() => undefined),
  readBase: readMainAt,
  applyStateMode,
  runScript,
  fetchMain,
  readMain: (path: string) => readMainAt(PROJECT_ROOT, path),
  stateBlocksOnMain,
  viewPullRequest,
  newClaimId: randomUUID,
  now: () => new Date().toISOString(),
});

/** A malformed request still answers with the display, so the band stays current. */
const respond = async (input: string): Promise<RpcResponse> => {
  mkdirSync(dirname(location.database), { recursive: true });
  const store = openStore(location.database, () => new Date().toISOString());
  try {
    const deps = depsFor(store);
    const parsed = RPC_REQUEST_SCHEMA.safeParse(parseJson(input));
    const result = parsed.success
      ? await perform(deps, parsed.data)
      : refusal(
          [...new Set(parsed.error.issues.map((issue) => issue.message))].join(
            ' ',
          ),
        );
    return {
      isOk: result.exitCode === 0,
      text: result.text,
      display: showDisplay(deps),
      isWatching: watchesBuild(deps),
      claims: result.claims ?? [],
      ...(result.brief === undefined ? {} : { brief: result.brief }),
    };
  } finally {
    store.close();
  }
};

const response = await respond(await Bun.stdin.text());
process.stdout.write(`${JSON.stringify(response)}\n`);
process.exitCode = response.isOk ? 0 : 1;
