import { describe, expect, test } from 'bun:test';
import { hasBlocks, resolveBlocks } from '../orchestrator/blocks.ts';

// Each fixture line is a string of its own, so no line of this file is a marker.
const lines = (...text: readonly string[]): string => text.join('\n');

const MIXED = lines(
  'shared',
  '// if: migration',
  'migration only',
  '// if: crud',
  'crud only',
  '// if: event-sourcing',
  'events only',
  '// end',
);

describe('resolveBlocks', () => {
  test('keeps a decided block whose flag is set and deletes the others', () => {
    const decisions = new Map([
      ['migration', true],
      ['crud', true],
      ['event-sourcing', false],
    ] as const);

    expect(resolveBlocks('a.ts', MIXED, decisions)).toBe(
      lines('shared', 'migration only', 'crud only'),
    );
  });

  test('leaves an undecided block with its markers', () => {
    const decisions = new Map([['migration', false]] as const);

    expect(resolveBlocks('a.ts', MIXED, decisions)).toBe(
      lines(
        'shared',
        '// if: crud',
        'crud only',
        '// if: event-sourcing',
        'events only',
        '// end',
      ),
    );
  });

  test('closes an undecided block before a decided one', () => {
    const text = lines(
      '// if: crud',
      'crud only',
      '// if: migration',
      'migration only',
      '// end',
    );

    expect(
      resolveBlocks('a.ts', text, new Map([['migration', true]] as const)),
    ).toBe(lines('// if: crud', 'crud only', '// end', 'migration only'));
  });

  test('reads the marker syntax of each kind of file', () => {
    const text = lines(
      '<!-- if: crud -->',
      'crud only',
      '<!-- end -->',
      'shared',
    );

    expect(
      resolveBlocks('DOMAIN.md', text, new Map([['crud', false]] as const)),
    ).toBe('shared');
    expect(hasBlocks('DOMAIN.md', text)).toBe(true);
    expect(hasBlocks('notes.txt', text)).toBe(false);
  });

  test('refuses an unknown flag and an unclosed block', () => {
    expect(() =>
      resolveBlocks('a.ts', lines('// if: nosql', 'x', '// end'), new Map()),
    ).toThrow('unknown flag nosql');
    expect(() =>
      resolveBlocks('a.ts', lines('// if: crud', 'x'), new Map()),
    ).toThrow('no end marker');
  });
});
