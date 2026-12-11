// The Claude Code mod imports this module, so it imports no Node or npm module.

export type Heredoc = {
  readonly delimiter: string;
  readonly expandsBody: boolean;
  readonly stripsTabs: boolean;
};

type HeredocOperator = {
  readonly end: number;
  readonly heredoc: Heredoc;
};

export const readHeredocOperator = (
  command: string,
  start: number,
): HeredocOperator | undefined => {
  const stripsTabs = command[start + 2] === '-';
  let index = start + (stripsTabs ? 3 : 2);
  while (command[index] === ' ' || command[index] === '\t') index += 1;

  const delimiter: string[] = [];
  let quoted = false;
  let quote: 'double' | 'single' | undefined;
  for (; index < command.length; index += 1) {
    const character = command[index];
    if (character === undefined) continue;
    if (quote === undefined && /[ \t\n;&|<>()]/u.test(character)) break;
    if (character === '\\' && quote !== 'single') {
      quoted = true;
      index += 1;
      delimiter.push(command[index] ?? '');
      continue;
    }
    if (character === "'" && quote !== 'double') {
      quoted = true;
      quote = quote === 'single' ? undefined : 'single';
      continue;
    }
    if (character === '"' && quote !== 'single') {
      quoted = true;
      quote = quote === 'double' ? undefined : 'double';
      continue;
    }
    delimiter.push(character);
  }

  if (quote !== undefined || delimiter.length === 0) return undefined;
  return {
    end: index,
    heredoc: {
      delimiter: delimiter.join(''),
      expandsBody: !quoted,
      stripsTabs,
    },
  };
};

type HeredocBody = {
  readonly expandsBody: boolean;
  readonly text: string;
};

type HeredocBodies = {
  readonly bodies: readonly HeredocBody[];
  readonly end: number;
};

export const readHeredocBodies = (
  command: string,
  start: number,
  heredocs: readonly Heredoc[],
): HeredocBodies | undefined => {
  const bodies: HeredocBody[] = [];
  let bodyStart = start;
  for (const heredoc of heredocs) {
    let lineStart = bodyStart;
    let bodyEnd: number | undefined;
    while (bodyEnd === undefined) {
      const newline = command.indexOf('\n', lineStart);
      const lineEnd = newline < 0 ? command.length : newline;
      const line = command.slice(lineStart, lineEnd);
      if (
        (heredoc.stripsTabs ? line.replace(/^\t+/u, '') : line) ===
        heredoc.delimiter
      ) {
        bodyEnd = lineStart;
      } else if (newline < 0) {
        return undefined;
      }
      lineStart = lineEnd + 1;
    }
    bodies.push({
      expandsBody: heredoc.expandsBody,
      text: command.slice(bodyStart, bodyEnd),
    });
    bodyStart = Math.min(lineStart, command.length);
  }
  return { bodies, end: bodyStart };
};
