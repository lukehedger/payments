import { atom, type EngineInterface, type On, read, update } from 'claude-code';
import { parseDisplay, runArca } from './arca-cli.ts';

// The band above the prompt shows the interviews, then the build plan. The pane shows both in full.

export const PROGRESS_PANE = 'arca-progress';

const display = atom(
  { plugin: 'wren', key: 'display' } as const,
  { band: '', pane: '' },
  { shape: 'display-1' },
);

/** Reads the progress the band and the pane draw. */
export async function refreshDisplay($: EngineInterface): Promise<void> {
  const shown = await runArca($, ['display']);
  const parsed = shown.isOk ? parseDisplay(shown.text) : undefined;
  if (parsed !== undefined) await update($, display, () => parsed);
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
