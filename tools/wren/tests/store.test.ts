import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../orchestrator/store.ts';

const directories: string[] = [];

const databasePath = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'arca-store-'));
  directories.push(directory);
  return join(directory, 'arca.db');
};

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const now = (): string => '2026-01-01T00:00:00.000Z';

describe('the store', () => {
  test('reads an interview it never wrote as not started', () => {
    const store = openStore(':memory:', now);

    expect(store.readInterview('domain')).toEqual({
      id: 'domain',
      status: 'not-started',
      scriptVersion: 1,
      attempt: 1,
      answers: {},
    });
  });

  test('keeps the answers across a reopen, so a later session resumes them', () => {
    const path = databasePath();
    const first = openStore(path, now);
    first.writeInterview({
      id: 'sdlc',
      status: 'paused',
      scriptVersion: 1,
      attempt: 1,
      answers: { branching: 'trunk' },
    });
    first.close();

    const second = openStore(path, now);

    expect(second.readInterview('sdlc')).toMatchObject({
      status: 'paused',
      answers: { branching: 'trunk' },
    });
    second.close();
  });

  test('reads only the answers of the current attempt after a redo', () => {
    const store = openStore(':memory:', now);
    store.writeInterview({
      id: 'sdlc',
      status: 'complete',
      scriptVersion: 1,
      attempt: 1,
      answers: { branching: 'trunk' },
    });
    store.writeInterview({
      id: 'sdlc',
      status: 'in-progress',
      scriptVersion: 1,
      attempt: 2,
      answers: {},
    });

    expect(store.readInterview('sdlc').answers).toEqual({});
  });

  test('starts the build once and keeps each step in plan order', () => {
    const store = openStore(':memory:', now);
    store.startBuild(['core', 'shell']);
    store.writeStep({
      id: 'shell',
      attempt: 1,
      status: 'failed',
      reason: 'Blocked.',
      ticket: '#7',
    });
    store.writeStep({
      id: 'core',
      attempt: 1,
      status: 'running',
      agentId: 'agent-1',
    });
    store.startBuild(['core', 'shell']);

    expect(store.readBuildStart()).toBe(now());
    expect(store.readSteps()).toEqual([
      { id: 'core', attempt: 1, status: 'running', agentId: 'agent-1' },
      {
        id: 'shell',
        attempt: 1,
        status: 'failed',
        reason: 'Blocked.',
        ticket: '#7',
      },
    ]);
  });

  test('replaces the outputs of an interview on each completion', () => {
    const store = openStore(':memory:', now);
    store.writeOutputs('sdlc', 1, [
      { path: 'AGENTS.md', sha256: 'a' },
      { path: 'CONTRIBUTING.md', sha256: 'b' },
    ]);
    store.writeOutputs('sdlc', 2, [{ path: 'AGENTS.md', sha256: 'c' }]);

    expect(store.readOutputs('sdlc')).toEqual([
      { path: 'AGENTS.md', sha256: 'c' },
    ]);
  });
});
