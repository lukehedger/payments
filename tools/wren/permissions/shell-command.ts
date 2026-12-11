// The Claude Code mod imports this module, so it imports no Node or npm module.
import {
  type Heredoc,
  readHeredocBodies,
  readHeredocOperator,
} from './heredoc.ts';

export const splitShellCommands = (command: string): string[] => {
  const commands: string[] = [];
  const current: string[] = [];
  const heredocs: Heredoc[] = [];
  let quote: 'double' | 'single' | undefined;

  const finishCommand = (): void => {
    const part = current.join('').trim();
    if (part !== '') commands.push(part);
    current.length = 0;
  };

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (character === undefined) continue;
    if (character === '\\') {
      current.push(character);
      const next = command[index + 1];
      if (next !== undefined) {
        current.push(next);
        index += 1;
      }
      continue;
    }
    if (quote === 'single') {
      current.push(character);
      if (character === "'") quote = undefined;
      continue;
    }
    if (character === "'" && quote === undefined) {
      quote = 'single';
      current.push(character);
      continue;
    }
    if (character === '"') {
      quote = quote === 'double' ? undefined : 'double';
      current.push(character);
      continue;
    }
    if (quote === undefined && command.startsWith('<<<', index)) {
      current.push('<<<');
      index += 2;
      continue;
    }
    if (quote === undefined && command.startsWith('<<', index)) {
      const operator = readHeredocOperator(command, index);
      if (operator !== undefined) {
        heredocs.push(operator.heredoc);
        current.push(command.slice(index, operator.end));
        index = operator.end - 1;
        continue;
      }
    }
    if (quote === undefined && /[;&|\n]/u.test(character)) {
      finishCommand();
      if (character === '\n' && heredocs.length > 0) {
        const result = readHeredocBodies(command, index + 1, heredocs);
        // Bash reads an unterminated heredoc body to the end of the input.
        if (result === undefined) return commands;
        heredocs.length = 0;
        index = result.end - 1;
      }
      continue;
    }
    if (quote === undefined && (character === '(' || character === ')')) {
      finishCommand();
      continue;
    }
    current.push(character);
  }

  finishCommand();
  return commands;
};

export type ShellWord = {
  readonly end: number;
  readonly start: number;
  readonly value: string;
};

export const shellWordsWithOffsets = (command: string): ShellWord[] => {
  const words: ShellWord[] = [];
  const current: string[] = [];
  let quote: 'double' | 'single' | undefined;
  let start = 0;

  const finishWord = (end: number): void => {
    if (current.length > 0) {
      words.push({ end, start, value: current.join('') });
    }
    current.length = 0;
    start = end + 1;
  };

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (character === undefined) continue;
    if (character === '\\') {
      const next = command[index + 1];
      if (next === '\n') {
        index += 1;
        continue;
      }
      if (next !== undefined) {
        current.push(next);
        index += 1;
      }
      continue;
    }
    if (quote === 'single') {
      if (character === "'") quote = undefined;
      else current.push(character);
      continue;
    }
    if (character === "'" && quote === undefined) {
      quote = 'single';
      continue;
    }
    if (character === '"') {
      quote = quote === 'double' ? undefined : 'double';
      continue;
    }
    if (quote === undefined && /\s/u.test(character)) {
      finishWord(index);
      continue;
    }
    current.push(character);
  }

  finishWord(command.length);
  return words;
};

export const shellWords = (command: string): string[] =>
  shellWordsWithOffsets(command).map((word) => word.value);
