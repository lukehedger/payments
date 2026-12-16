import type { EngineInterface } from 'claude-code';
import type {
  Claim,
  RpcAction,
  RpcRequest,
  RpcResponse,
} from '../orchestrator/rpc.ts';
import { applyDisplay } from './progress.tsx';

// The hooks module has no Node, so the orchestrator's SQLite store lives behind its CLI. One request goes in on
// stdin and one response comes back, with the display, so each call needs one process.

const CLI_TIMEOUT_MS = 120_000;

export type Answer = Pick<RpcResponse, 'isOk' | 'text' | 'claims'> &
  Partial<Pick<RpcResponse, 'brief'>>;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isClaim = (value: unknown): value is Claim =>
  isRecord(value) &&
  typeof value.step === 'string' &&
  typeof value.claimId === 'string' &&
  typeof value.description === 'string' &&
  typeof value.prompt === 'string';

/** The mod cannot load Zod, so it checks the one shape the CLI writes by hand. */
const parseResponse = (text: string): RpcResponse | undefined => {
  const value = parseJson(text);
  if (!isRecord(value) || !isRecord(value.display)) return undefined;
  const { band, pane } = value.display;
  if (typeof band !== 'string' || typeof pane !== 'string') return undefined;
  if (typeof value.isOk !== 'boolean' || typeof value.text !== 'string')
    return undefined;
  if (typeof value.isWatching !== 'boolean' || !Array.isArray(value.claims))
    return undefined;
  if (value.brief !== undefined && typeof value.brief !== 'string')
    return undefined;
  return {
    isOk: value.isOk,
    text: value.text,
    display: { band, pane },
    isWatching: value.isWatching,
    claims: value.claims.filter(isClaim),
    ...(value.brief === undefined ? {} : { brief: value.brief }),
  };
};

async function send(
  $: EngineInterface,
  action: RpcAction,
  body: Readonly<Record<string, unknown>>,
): Promise<Answer> {
  const ran = await $.process.run(['bun', `${$.plugin.root}/scripts/arca.ts`], {
    cwd: $.plugin.root,
    stdin: JSON.stringify({ ...body, action }),
    timeoutMs: CLI_TIMEOUT_MS,
  });
  const response = parseResponse(ran.stdout);
  if (response === undefined) {
    const detail = ran.stderr.trim();
    return {
      isOk: false,
      text:
        detail === '' ? `arca ${action} exited with ${ran.exitCode}.` : detail,
      claims: [],
    };
  }
  await applyDisplay($, response.display, response.isWatching);
  return response;
}

/** Asks the orchestrator CLI, then draws the display it answered with. */
export function callArca(
  $: EngineInterface,
  request: RpcRequest,
): Promise<Answer> {
  return send($, request.action, request);
}

/** Hands text a person or the model gave to the CLI as it stands. The CLI parses it, so the mod checks nothing. */
export function callArcaWith(
  $: EngineInterface,
  action: RpcAction,
  body: Readonly<Record<string, unknown>>,
): Promise<Answer> {
  return send($, action, body);
}
