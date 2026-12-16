// Finds the project root in each checkout and the one database every worktree shares.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const git = (cwd: string, ...args: readonly string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

export type Location = {
  /** Lives in the primary checkout, so a session in any worktree reads the same record. */
  readonly database: string;
  /** The project root inside the checkout that holds `cwd`. A migration's project root is its app directory. */
  readonly projectRootOf: (cwd: string) => string;
  /** A linked worktree has a Git directory of its own beneath the common one. */
  readonly isLinkedWorktree: (cwd: string) => boolean;
};

export const locate = (projectRoot: string): Location => {
  const real = realpathSync(projectRoot);
  const prefix = relative(
    realpathSync(git(real, 'rev-parse', '--show-toplevel')),
    real,
  );
  const commonDirectory = git(
    real,
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  );
  const primaryRoot = join(dirname(commonDirectory), prefix);
  return {
    database: join(primaryRoot, '.arca', 'arca.db'),
    projectRootOf: (cwd) =>
      join(git(cwd, 'rev-parse', '--show-toplevel'), prefix),
    isLinkedWorktree: (cwd) =>
      git(cwd, 'rev-parse', '--path-format=absolute', '--git-dir') !==
      git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
  };
};
