import { Database } from 'bun:sqlite';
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
    store.writeOutputs('migration', 1, [
      { path: 'docs/migration-plan.md', sha256: 'a', baseSha256: undefined },
      { path: 'docs/parity-tests.md', sha256: 'b', baseSha256: undefined },
    ]);
    store.writeOutputs('migration', 2, [
      { path: 'docs/migration-plan.md', sha256: 'c', baseSha256: 'a' },
    ]);

    expect(store.readOutputs('migration')).toEqual([
      { path: 'docs/migration-plan.md', sha256: 'c', baseSha256: 'a' },
    ]);
  });

  test('reads the answers of the attempt that last completed', () => {
    const store = openStore(':memory:', now);
    store.writeInterview({
      id: 'sdlc',
      status: 'complete',
      scriptVersion: 1,
      attempt: 1,
      answers: { branching: 'trunk' },
    });
    store.writeOutputs('sdlc', 1, [
      { path: 'CONTRIBUTING.md', sha256: 'a', baseSha256: undefined },
    ]);
    store.writeInterview({
      id: 'sdlc',
      status: 'in-progress',
      scriptVersion: 1,
      attempt: 2,
      answers: { branching: 'gitflow' },
    });

    expect(store.readCompletedAnswers('sdlc')).toEqual({ branching: 'trunk' });
    expect(store.readCompletedAnswers('domain')).toEqual({});
  });

  test('arms a started build once', () => {
    const store = openStore(':memory:', now);
    store.armBuild();
    expect(store.isBuildArmed()).toBe(false);

    store.startBuild(['core']);
    expect(store.isBuildArmed()).toBe(false);
    store.armBuild();
    expect(store.isBuildArmed()).toBe(true);
  });

  test('adds the newer columns to a schema 1 database', () => {
    const path = databasePath();
    const legacy = new Database(path);
    legacy.run(`
      create table outputs (interview_id text not null, path text not null, attempt integer not null,
        sha256 text not null, written_at text not null, primary key (interview_id, path));
      create table build (id integer primary key check (id = 1), started_at text not null);
      insert into outputs values ('sdlc', 'CONTRIBUTING.md', 1, 'a', 'then');
      insert into build values (1, 'then');
      pragma user_version = 1;
    `);
    legacy.close();

    const store = openStore(path, now);

    expect(store.readOutputs('sdlc')).toEqual([
      { path: 'CONTRIBUTING.md', sha256: 'a', baseSha256: undefined },
    ]);
    expect(store.isBuildArmed()).toBe(false);
    store.close();
  });

  test('keeps a claim and the pull request a step builds on', () => {
    const store = openStore(':memory:', now);
    const prior = {
      pullRequest: 'https://github.com/org/repo/pull/1',
      summary: 'Built.',
    };
    store.startBuild(['core', 'shell', 'infra']);
    store.writeStep({
      id: 'core',
      attempt: 2,
      status: 'starting',
      claimId: 'claim-1',
      claimedAt: now(),
      prior: { ...prior, state: 'open' },
    });
    store.writeStep({
      id: 'shell',
      attempt: 2,
      status: 'pending',
      prior: { ...prior, state: 'merged' },
    });
    store.writeStep({
      id: 'infra',
      attempt: 1,
      status: 'skipped',
      reason: 'Built by hand.',
    });

    expect(store.readSteps()).toEqual([
      {
        id: 'core',
        attempt: 2,
        status: 'starting',
        claimId: 'claim-1',
        claimedAt: now(),
        prior: { ...prior, state: 'open' },
      },
      {
        id: 'shell',
        attempt: 2,
        status: 'pending',
        prior: { ...prior, state: 'merged' },
      },
      { id: 'infra', attempt: 1, status: 'skipped', reason: 'Built by hand.' },
    ]);
  });

  test('turns auto-advance on and off for a started build', () => {
    const store = openStore(':memory:', now);
    store.startBuild(['core']);
    expect(store.isAutoAdvance()).toBe(false);

    store.setAutoAdvance(true);
    expect(store.isAutoAdvance()).toBe(true);
    store.setAutoAdvance(false);
    expect(store.isAutoAdvance()).toBe(false);
  });

  test('adds the claim columns to a schema 2 database', () => {
    const path = databasePath();
    const legacy = new Database(path);
    legacy.run(`
      create table build (id integer primary key check (id = 1), started_at text not null, armed_at text);
      create table steps (id text primary key, status text not null, attempt integer not null, agent_id text,
        pull_request text, summary text, reason text, ticket text, updated_at text not null);
      insert into build values (1, 'then', 'then');
      insert into steps (id, status, attempt, agent_id, updated_at) values ('core', 'running', 1, 'agent-1', 'then');
      pragma user_version = 2;
    `);
    legacy.close();

    const store = openStore(path, now);

    expect(store.readSteps()).toEqual([
      { id: 'core', attempt: 1, status: 'running', agentId: 'agent-1' },
    ]);
    expect(store.isAutoAdvance()).toBe(false);
    store.close();
  });

  test('refuses a database a newer orchestrator wrote', () => {
    const path = databasePath();
    const newer = new Database(path);
    newer.run('pragma user_version = 99');
    newer.close();

    expect(() => openStore(path, now)).toThrow('schema 99');
  });
});
