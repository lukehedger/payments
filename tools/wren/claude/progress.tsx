import { atom, type EngineInterface, type On, read, update } from 'claude-code';
import type { Display } from '../orchestrator/display.ts';

// The band above the prompt shows the interviews, then the build plan. The pane shows both in full.

export const PROGRESS_PANE = 'arca-progress';

const display = atom(
  { plugin: 'wren', key: 'display' } as const,
  { band: '', pane: '' },
  { shape: 'display-1' },
);

/** Whether the periodic tick has work, as the orchestrator last answered. */
const watching = atom({ plugin: 'wren', key: 'isWatching' } as const, false);

/** Draws the progress the orchestrator answered with. */
export async function applyDisplay(
  $: EngineInterface,
  shown: Display,
  isWatching: boolean,
): Promise<void> {
  await update($, display, () => shown);
  await update($, watching, () => isWatching);
}

export function isWatching($: EngineInterface): Promise<boolean> {
  return read($, watching);
}

export const registerProgress = (on: On): void => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { band } = await read($, display);
    if (band === '' || e.props.hasSurvey) return next(e);
    const { Box, Text } = $.ui.resolve(e);
    return (
      <Box>
        <Text dimColor>{band} · /arca</Text>
      </Box>
    );
  });

  on(
    'ui.render',
    { component: 'Pane', requestId: PROGRESS_PANE },
    async ($, e) => {
      const { pane } = await read($, display);
      const { Box, Markdown, Text } = $.ui.resolve(e);
      return (
        <Box flexDirection="column">
          {pane === '' ? (
            <Text dimColor>The orchestrator has not answered yet.</Text>
          ) : (
            <Markdown text={pane} />
          )}
        </Box>
      );
    },
  );
};
