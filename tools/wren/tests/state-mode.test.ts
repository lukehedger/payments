import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyStateMode } from '../orchestrator/state-mode.ts';

const roots: string[] = [];

const checkout = (
  files: Readonly<Record<string, readonly string[]>>,
): string => {
  const root = mkdtempSync(join(tmpdir(), 'arca-state-mode-'));
  roots.push(root);
  for (const [path, lines] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), lines.join('\n'));
  }
  return root;
};

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe('applyStateMode', () => {
  test('keeps the chosen mode, deletes the other and removes a file left empty', async () => {
    const root = checkout({
      'DOMAIN.md': [
        '# Domain',
        '<!-- if: event-sourcing -->',
        'Events.',
        '<!-- if: crud -->',
        'Records.',
        '<!-- end -->',
      ],
      'packages/store/crud.ts': [
        '// if: crud',
        'export const crud = 1;',
        '// end',
      ],
      'node_modules/x/index.ts': ['// if: crud', 'untouched', '// end'],
    });

    const applied = await applyStateMode(root, 'event-sourcing');

    expect(applied).toEqual({
      changed: ['DOMAIN.md'],
      removed: ['packages/store/crud.ts'],
    });
    expect(readFileSync(join(root, 'DOMAIN.md'), 'utf8')).toBe(
      '# Domain\nEvents.',
    );
    expect(existsSync(join(root, 'packages/store/crud.ts'))).toBe(false);
    expect(existsSync(join(root, 'node_modules/x/index.ts'))).toBe(true);
  });

  test('changes nothing in a checkout that holds one mode', async () => {
    const root = checkout({ 'README.md': ['# Readme'] });

    expect(await applyStateMode(root, 'crud')).toEqual({
      changed: [],
      removed: [],
    });
  });
});
