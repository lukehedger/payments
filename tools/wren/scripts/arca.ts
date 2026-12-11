// The orchestrator CLI. The Claude Code mod runs it for every command and tool, and prints what it prints.
// Usage: bun tools/wren/scripts/arca.ts <display | interview <action> ... | build <action> ...>
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  type BuildDeps,
  confirmMerge,
  listRunnable,
  markStarted,
  type PullRequestState,
  recordReport,
  recordSessionEnd,
  recordTicket,
  reconcile,
  retry,
  showDisplay,
  startBuild,
  syncReviews,
} from '../orchestrator/build-commands.ts';
import {
  type CheckScript,
  changeInterview,
  finishInterview,
  type InterviewDeps,
  recordAnswer,
  type Result,
  refusal,
  type ScriptRun,
} from '../orchestrator/interview-commands.ts';
import { locate } from '../orchestrator/locate.ts';
import { PROJECT_KIND } from '../orchestrator/project.ts';
import { applyStateMode } from '../orchestrator/state-mode.ts';
import { openStore } from '../orchestrator/store.ts';
import { parseInterviewId, parseStepId } from '../orchestrator/vocabulary.ts';

class UsageError extends Error {}

const fail = (message: string): never => {
  throw new UsageError(message);
};

const PROJECT_ROOT = resolve(import.meta.dirname, '../../..');

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    agent: { type: 'string' },
    answer: { type: 'string' },
    cwd: { type: 'string' },
    live: { type: 'string', default: '' },
    outcome: { type: 'string' },
    'pull-request': { type: 'string' },
    reason: { type: 'string' },
    summary: { type: 'string', default: '' },
    ticket: { type: 'string' },
  },
});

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

const missingOnMain = async (
  paths: readonly string[],
): Promise<readonly string[] | undefined> => {
  if (
    run(['git', 'fetch', '--quiet', 'origin', 'main'], PROJECT_ROOT)
      .exitCode !== 0
  )
    return undefined;
  const prefix = run(
    ['git', 'rev-parse', '--show-prefix'],
    PROJECT_ROOT,
  ).stdout;
  return paths.filter(
    (path) =>
      run(
        ['git', 'cat-file', '-e', `origin/main:${prefix}${path}`],
        PROJECT_ROOT,
      ).exitCode !== 0,
  );
};

const PULL_REQUEST_STATES: Readonly<Record<string, PullRequestState>> = {
  OPEN: 'open',
  MERGED: 'merged',
  CLOSED: 'closed',
};

const pullRequestState = async (
  url: string,
): Promise<PullRequestState | undefined> => {
  const viewed = run(
    ['gh', 'pr', 'view', url, '--json', 'state', '--jq', '.state'],
    PROJECT_ROOT,
  );
  return viewed.exitCode === 0 ? PULL_REQUEST_STATES[viewed.stdout] : undefined;
};

const required = (value: string | undefined, name: string): string =>
  value === undefined || value === '' ? fail(`${name} is required.`) : value;

const interviewIdAt = (
  index: number,
): NonNullable<ReturnType<typeof parseInterviewId>> =>
  parseInterviewId(positionals[index] ?? '') ??
  fail(
    'Name an interview: domain, architecture, ticketing, sdlc or migration.',
  );

const stepIdAt = (index: number): NonNullable<ReturnType<typeof parseStepId>> =>
  parseStepId(positionals[index] ?? '') ??
  fail('Name a step: core, shell, infra, pipelines or prepare-migration.');

const interview = (deps: InterviewDeps): Result | Promise<Result> => {
  const action = positionals[1];
  switch (action) {
    case 'start':
    case 'resume':
    case 'pause':
    case 'redo':
      return changeInterview(deps, action, interviewIdAt(2));
    case 'answer':
      return recordAnswer(
        deps,
        interviewIdAt(2),
        required(positionals[3], 'The question'),
        required(values.answer, '--answer'),
      );
    case 'complete':
      return finishInterview(
        deps,
        interviewIdAt(2),
        required(values.cwd, '--cwd'),
      );
    default:
      return refusal(
        'Usage: interview <start|resume|pause|redo|answer|complete> <interview>',
      );
  }
};

const build = (deps: BuildDeps): Result | Promise<Result> => {
  switch (positionals[1]) {
    case 'start':
      return startBuild(deps);
    case 'runnable':
      return listRunnable(deps);
    case 'started':
      return markStarted(
        deps.store,
        stepIdAt(2),
        required(values.agent, '--agent'),
      );
    case 'report':
      return recordReport(
        deps.store,
        stepIdAt(2),
        values.outcome === 'shipped'
          ? {
              outcome: 'shipped',
              pullRequest: required(values['pull-request'], '--pull-request'),
              summary: values.summary,
            }
          : { outcome: 'blocked', reason: required(values.reason, '--reason') },
      );
    case 'ended':
      return recordSessionEnd(deps.store, required(values.agent, '--agent'));
    case 'reconcile':
      return reconcile(
        deps.store,
        values.live.split(',').filter((id) => id !== ''),
      );
    case 'sync':
      return syncReviews(deps);
    case 'merged':
      return confirmMerge(deps.store, stepIdAt(2));
    case 'retry':
      return retry(deps.store, stepIdAt(2));
    case 'ticket':
      return recordTicket(
        deps.store,
        stepIdAt(2),
        required(values.ticket, '--ticket'),
      );
    default:
      return refusal(
        'Usage: build <start|runnable|started|report|ended|reconcile|sync|merged|retry|ticket>',
      );
  }
};

const main = async (): Promise<Result> => {
  const location = locate(PROJECT_ROOT);
  mkdirSync(dirname(location.database), { recursive: true });
  const store = openStore(location.database, () => new Date().toISOString());
  try {
    const deps = {
      store,
      kind: PROJECT_KIND,
      projectRootOf: location.projectRootOf,
      readFile: (path: string) => readFile(path, 'utf8').catch(() => undefined),
      applyStateMode,
      runScript,
      missingOnMain,
      pullRequestState,
    };
    if (positionals[0] === 'display') return showDisplay(deps);
    if (positionals[0] === 'interview') return await interview(deps);
    if (positionals[0] === 'build') return await build(deps);
    return refusal('Usage: arca.ts <display | interview ... | build ...>');
  } finally {
    store.close();
  }
};

const result = await main().catch((error: unknown) => {
  if (error instanceof UsageError) return refusal(error.message);
  throw error;
});
if (result.exitCode === 0) console.info(result.text);
else console.error(result.text);
process.exitCode = result.exitCode;
