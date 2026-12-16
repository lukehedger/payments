import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { openStore } from '../orchestrator/store.ts';
import { INTERVIEW_IDS } from '../orchestrator/vocabulary.ts';
import { answeredRecord } from './answers.ts';

const PROCESSES = 6;

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/** Runs one claiming process per slot against the database at `path`, all at once, and answers what each claimed. */
const claimAtOnce = (path: string): Promise<readonly (readonly string[])[]> =>
  Promise.all(
    Array.from({ length: PROCESSES }, async () => {
      const child = Bun.spawn(
        [process.execPath, join(import.meta.dirname, 'claim-race.ts'), path],
        { stdout: 'pipe', stderr: 'inherit' },
      );
      const [stdout, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        child.exited,
      ]);
      expect(exitCode).toBe(0);
      return z.array(z.string()).parse(JSON.parse(stdout));
    }),
  );

const temporaryDatabase = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'arca-claim-'));
  directories.push(directory);
  return join(directory, 'arca.db');
};

test('creates one new database from processes that open it at the same time', async () => {
  const claims = await claimAtOnce(temporaryDatabase());

  expect(claims.flat()).toEqual([]);
});

test('claims each runnable step once across processes that claim at the same time', async () => {
  const path = temporaryDatabase();
  const store = openStore(path, () => new Date().toISOString());
  for (const id of INTERVIEW_IDS)
    store.writeInterview(answeredRecord(id, 'greenfield', 'complete'));
  store.startBuild(['core', 'shell']);
  store.armBuild();
  store.close();

  const claims = await claimAtOnce(path);

  expect(claims.flat()).toEqual(['core']);
  const reopened = openStore(path, () => new Date().toISOString());
  expect(reopened.readSteps()[0]?.status).toBe('starting');
  reopened.close();
});
