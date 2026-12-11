import type { EngineInterface } from 'claude-code';

// The hooks module has no Node, so the orchestrator's SQLite store lives behind its CLI.

const CLI_TIMEOUT_MS = 120_000;

export type CliResult = { readonly isOk: boolean; readonly text: string };

export async function runArca(
  $: EngineInterface,
  args: readonly string[],
): Promise<CliResult> {
  const ran = await $.process.run(
    ['bun', `${$.plugin.root}/scripts/arca.ts`, ...args],
    {
      cwd: $.plugin.root,
      timeoutMs: CLI_TIMEOUT_MS,
    },
  );
  const text = (ran.exitCode === 0 ? ran.stdout : ran.stderr).trim();
  return {
    isOk: ran.exitCode === 0,
    text:
      text === '' ? `arca ${args[0] ?? ''} exited with ${ran.exitCode}.` : text,
  };
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stringOf = (
  record: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined => {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
};

export type Display = { readonly band: string; readonly pane: string };

export const parseDisplay = (text: string): Display | undefined => {
  const value = parseJson(text);
  if (!isRecord(value)) return undefined;
  const band = stringOf(value, 'band');
  const pane = stringOf(value, 'pane');
  return band === undefined || pane === undefined ? undefined : { band, pane };
};

export type RunnableStep = {
  readonly step: string;
  readonly description: string;
  readonly prompt: string;
};

export const parseRunnable = (text: string): readonly RunnableStep[] => {
  const value = parseJson(text);
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (!isRecord(entry)) return [];
    const step = stringOf(entry, 'step');
    const description = stringOf(entry, 'description');
    const prompt = stringOf(entry, 'prompt');
    return step === undefined ||
      description === undefined ||
      prompt === undefined
      ? []
      : [{ step, description, prompt }];
  });
};

export type BuildStart = {
  readonly message: string;
  readonly offerTickets: boolean;
};

export const parseBuildStart = (text: string): BuildStart | undefined => {
  const value = parseJson(text);
  if (!isRecord(value)) return undefined;
  const message = stringOf(value, 'message');
  return message === undefined
    ? undefined
    : { message, offerTickets: value.offerTickets === true };
};

/** A tool's argument the model must give as a string. */
export const argumentOf = (
  input: Readonly<Record<string, unknown>>,
  key: string,
): string => {
  const value = input[key];
  return typeof value === 'string' ? value : '';
};
