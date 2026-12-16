import { expect, test } from 'bun:test';
import { createSecretReader } from '../index.ts';

test('reads a secret again only once the cache expires', async () => {
  const clock = { now: new Date('2026-03-01T10:00:00.000Z') };
  const reads = { count: 0 };
  const readSecret = createSecretReader({
    secretId: 'notification-secret',
    clock: () => clock.now,
    cacheMs: 1_000,
    client: {
      send: async () => {
        reads.count += 1;
        return { SecretString: `secret-${reads.count}`, $metadata: {} };
      },
    },
  });

  expect(await readSecret()).toBe('secret-1');
  expect(await readSecret()).toBe('secret-1');
  clock.now = new Date('2026-03-01T10:00:02.000Z');
  expect(await readSecret()).toBe('secret-2');
});
