// Resolves the conditional blocks of a file. Bootstrap decides the project kind and the
// architecture interview decides the state mode, so a block whose flag is undecided stays as written.
// It imports no Node module, because bootstrap and the orchestrator both run it.

export type Flag = 'greenfield' | 'migration' | 'event-sourcing' | 'crud';

/** Each decided flag maps to whether its blocks stay. A flag left out is undecided. */
export type Decisions = ReadonlyMap<Flag, boolean>;

const FLAGS: readonly Flag[] = [
  'greenfield',
  'migration',
  'event-sourcing',
  'crud',
];

type MarkerStyle = 'html' | 'slash' | 'hash';

const STYLE_BY_EXTENSION: Readonly<Record<string, MarkerStyle>> = {
  '.md': 'html',
  '.ts': 'slash',
  '.tsx': 'slash',
  '.yml': 'hash',
  '.yaml': 'hash',
};

const STYLE_BY_NAME: Readonly<Record<string, MarkerStyle>> = {
  CODEOWNERS: 'hash',
  '.gitignore': 'hash',
};

const MARKER: Readonly<Record<MarkerStyle, RegExp>> = {
  html: /^\s*<!--\s*(if: [a-z-]+|end)\s*-->\s*$/u,
  slash: /^\s*\/\/\s*(if: [a-z-]+|end)\s*$/u,
  hash: /^\s*#\s*(if: [a-z-]+|end)\s*$/u,
};

const END_MARKER: Readonly<Record<MarkerStyle, string>> = {
  html: '<!-- end -->',
  slash: '// end',
  hash: '# end',
};

const baseName = (path: string): string =>
  path.slice(path.lastIndexOf('/') + 1);

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot);
};

const markerStyleOf = (path: string): MarkerStyle | undefined => {
  const name = baseName(path);
  return STYLE_BY_NAME[name] ?? STYLE_BY_EXTENSION[extensionOf(name)];
};

const parseFlag = (path: string, lineNumber: number, value: string): Flag => {
  const flag = FLAGS.find((candidate) => candidate === value);
  if (flag === undefined) {
    throw new Error(`${path}:${lineNumber}: unknown flag ${value}`);
  }
  return flag;
};

/** The block a line sits in: none, a decided one or one left for a later decision. */
type Open =
  | { readonly kind: 'none' }
  | { readonly kind: 'decided'; readonly flag: Flag; readonly isKept: boolean }
  | { readonly kind: 'undecided'; readonly flag: Flag };

const NONE: Open = { kind: 'none' };

/** Holds a conditional marker in a file whose syntax has markers. */
export const hasBlocks = (path: string, text: string): boolean => {
  const style = markerStyleOf(path);
  if (style === undefined) return false;
  return text.split('\n').some((line) => MARKER[style].test(line));
};

/**
 * Keeps each decided block whose flag is set, deletes every other decided block and
 * leaves each undecided block with its markers. Blocks do not nest.
 */
export const resolveBlocks = (
  path: string,
  text: string,
  decisions: Decisions,
): string => {
  const style = markerStyleOf(path);
  if (style === undefined) return text;

  const kept: string[] = [];
  const state = text.split('\n').reduce<Open>((open, line, index) => {
    const marker = MARKER[style].exec(line)?.[1];
    if (marker === undefined) {
      if (open.kind !== 'decided' || open.isKept) kept.push(line);
      return open;
    }
    if (marker === 'end') {
      if (open.kind === 'none') {
        throw new Error(`${path}:${index + 1}: end marker outside a block`);
      }
      if (open.kind === 'undecided') kept.push(line);
      return NONE;
    }
    const flag = parseFlag(path, index + 1, marker.slice('if: '.length));
    const isKept = decisions.get(flag);
    if (isKept === undefined) {
      kept.push(line);
      return { kind: 'undecided', flag };
    }
    // An undecided block runs to the next marker, so a decided one after it must close it first.
    if (open.kind === 'undecided') kept.push(END_MARKER[style]);
    return { kind: 'decided', flag, isKept };
  }, NONE);
  if (state.kind !== 'none') {
    throw new Error(`${path}: the ${state.flag} block has no end marker`);
  }

  return kept
    .join('\n')
    .replace(/^\n+/u, '')
    .replace(/\n{3,}/gu, '\n\n');
};
