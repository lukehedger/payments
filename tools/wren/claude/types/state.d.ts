// The state the wren mod keeps for its progress band and pane.
export type WrenDisplay = { band: string; pane: string };

declare module 'claude-code' {
  interface PluginState {
    wren: { display: Shaped<WrenDisplay> };
  }
}
