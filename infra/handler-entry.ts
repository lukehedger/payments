import { join } from 'node:path';

// Resolves a handler path from the repository root, so the synth finds it from any working directory.
export const handlerEntry = (path: string): string =>
  join(import.meta.dirname, '..', path);
