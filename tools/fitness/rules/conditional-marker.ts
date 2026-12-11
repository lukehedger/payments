import { defineRule } from '@oxlint/plugins';

// The architecture interview deletes the blocks of the state mode it does not choose, line by line.
// A marker that the formatter moved, or that sits inside a statement, makes it keep or delete the wrong code.
const MARKER = /^\s*(?:if: [a-z-]+|end)\s*$/u;

type Statement = {
  readonly type: string;
  readonly start: number;
  readonly end: number;
};

type Marker = {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly column: number;
};

const problemOf = (
  body: readonly Statement[],
  lines: readonly string[],
  marker: Marker,
): string | undefined => {
  const lineText = lines[marker.line - 1] ?? '';
  if (lineText.slice(0, marker.column).trim() !== '') {
    return 'Put the conditional marker on a line of its own. Applying the state mode keeps or deletes whole lines.';
  }
  if (
    body.some(
      (statement) =>
        statement.start < marker.start && marker.end <= statement.end,
    )
  ) {
    return 'Move the conditional marker between top-level statements. Applying the state mode deletes whole lines, so a marker inside a statement leaves part of it behind.';
  }
  const before = body.findLast((statement) => statement.end <= marker.start);
  const after = body.find((statement) => statement.start >= marker.end);
  if (
    before?.type === 'ImportDeclaration' &&
    after?.type === 'ImportDeclaration'
  ) {
    return "Move the conditional marker out of the run of imports. oxfmt sorts imports across it, so the block gains or loses another mode's imports. Put a whole-file block's marker on the first line.";
  }
  if (
    after?.type === 'ImportDeclaration' &&
    (lines[marker.line] ?? '').trim() !== ''
  ) {
    return 'Leave a blank line after the conditional marker. Without one, oxfmt treats the marker as the comment of the import below it and moves it when it sorts the imports.';
  }
  return undefined;
};

export const conditionalMarker = defineRule({
  meta: { type: 'problem' },
  create: (context) => ({
    Program: (program) => {
      const { lines } = context.sourceCode;
      for (const comment of program.comments) {
        if (comment.type !== 'Line' || !MARKER.test(comment.value)) continue;
        const problem = problemOf(program.body, lines, {
          start: comment.start,
          end: comment.end,
          line: comment.loc.start.line,
          column: comment.loc.start.column,
        });
        if (problem !== undefined)
          context.report({ loc: comment.loc, message: problem });
      }
    },
  }),
});
