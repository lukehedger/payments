// Claims the runnable steps of the database it is given, as one orchestrator process would, and prints the steps it claimed.
// claim-race.test.ts runs several at once against one file.
import { randomUUID } from 'node:crypto';
import { claimRunnable } from '../orchestrator/build-commands.ts';
import { openStore } from '../orchestrator/store.ts';

const [path = ''] = process.argv.slice(2);
const store = openStore(path, () => new Date().toISOString());
const claimed = await claimRunnable({
  store,
  kind: 'greenfield',
  // The pause lets every process pass the first check before any of them claims.
  fetchMain: () => Bun.sleep(100).then(() => true),
  readMain: async () => 'Written.',
  stateBlocksOnMain: async () => [],
  viewPullRequest: async () => undefined,
  newClaimId: randomUUID,
  now: () => new Date().toISOString(),
});
store.close();
process.stdout.write(
  JSON.stringify((claimed.claims ?? []).map((claim) => claim.step)),
);
