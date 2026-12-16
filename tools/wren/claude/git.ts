import type { EngineInterface } from 'claude-code';

// Git through Claude Code's process API, and the origin/main that every worktree starts from.

const GIT_TIMEOUT_MS = 60_000;

export type GitResult = {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
};

export function git(
  $: EngineInterface,
  cwd: string,
  arguments_: readonly string[],
): Promise<GitResult> {
  return $.process.run(['git', '-C', cwd, ...arguments_], {
    timeoutMs: GIT_TIMEOUT_MS,
  });
}

export const detail = (result: GitResult, fallback: string): string =>
  result.stderr.trim() === '' ? fallback : result.stderr.trim();

const WORKTREE_PATTERN = '/.claude/worktrees/';

/** Claude Code does not ignore its worktrees, and a migration's `.gitignore` sits below the repository root, so the clone's own exclude file does it. */
async function ignoreWorktrees($: EngineInterface, cwd: string): Promise<void> {
  const common = await git($, cwd, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  if (common.exitCode !== 0)
    throw new Error(detail(common, 'git rev-parse failed'));
  const path = `${common.stdout.trim()}/info/exclude`;
  const current = await $.fs.read(path).catch(() => '');
  if (current.split('\n').includes(WORKTREE_PATTERN)) return;
  const separator = current === '' || current.endsWith('\n') ? '' : '\n';
  await $.fs.write(path, `${current}${separator}${WORKTREE_PATTERN}\n`);
}

/**
 * Fetches origin/main before Claude Code creates a worktree, and answers why not when it cannot. Claude Code skips
 * its own fetch when the last one is under a day old and falls back to a stale ref when it fails.
 */
export async function refreshOriginMain(
  $: EngineInterface,
  cwd: string,
): Promise<string | undefined> {
  const fetched = await git($, cwd, ['fetch', 'origin', 'main']);
  if (fetched.exitCode !== 0) {
    return `wren starts every worktree from a fresh origin/main, and the fetch failed: ${detail(fetched, 'git fetch failed')}.`;
  }
  // A repository that was not cloned has no origin/HEAD, so Claude Code would branch from the local HEAD.
  const head = await git($, cwd, [
    'symbolic-ref',
    '--quiet',
    'refs/remotes/origin/HEAD',
  ]);
  if (head.exitCode !== 0) {
    const set = await git($, cwd, ['remote', 'set-head', 'origin', 'main']);
    if (set.exitCode !== 0) {
      return `wren could not point origin/HEAD at origin/main: ${detail(set, 'git remote set-head failed')}.`;
    }
  }
  await ignoreWorktrees($, cwd).catch((error: unknown) =>
    $.ui.log(
      `wren could not add ${WORKTREE_PATTERN} to .git/info/exclude: ${error instanceof Error ? error.message : 'unknown error'}`,
    ),
  );
  return undefined;
}
