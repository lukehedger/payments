// Applies the state mode the architecture interview chose to every file in a checkout.
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { type Decisions, hasBlocks, resolveBlocks } from './blocks.ts';
import type { StateMode } from './vocabulary.ts';

const SKIPPED = new Set([
  'node_modules',
  '.git',
  '.arca',
  '.turbo',
  'cdk.out',
  '.stryker-tmp',
  'worktrees',
]);

export const decisionsFor = (mode: StateMode): Decisions =>
  new Map([
    ['event-sourcing', mode === 'event-sourcing'],
    ['crud', mode === 'crud'],
  ]);

const listFiles = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory())
        return SKIPPED.has(entry.name) ? [] : listFiles(path);
      return entry.isFile() ? [path] : [];
    }),
  );
  return nested.flat();
};

export type Applied = {
  readonly changed: readonly string[];
  readonly removed: readonly string[];
};

/** Keeps the chosen mode's blocks, deletes the other mode's and removes each file left empty. */
export const applyStateMode = async (
  root: string,
  mode: StateMode,
): Promise<Applied> => {
  const decisions = decisionsFor(mode);
  const results = await Promise.all(
    (await listFiles(root)).map(async (path) => {
      const name = relative(root, path);
      const text = await readFile(path, 'utf8');
      if (!hasBlocks(name, text)) return { name, action: 'kept' as const };
      const resolved = resolveBlocks(name, text, decisions);
      if (resolved === text) return { name, action: 'kept' as const };
      if (resolved.trim() === '') {
        await rm(path);
        return { name, action: 'removed' as const };
      }
      await writeFile(path, resolved);
      return { name, action: 'changed' as const };
    }),
  );
  const named = (action: 'changed' | 'removed'): string[] =>
    results
      .filter((result) => result.action === action)
      .map((result) => result.name)
      .sort();
  return { changed: named('changed'), removed: named('removed') };
};
