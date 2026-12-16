import {
  type BuildDeps,
  releaseStaleClaims,
  saveStep,
  withStep,
} from './build-commands.ts';
import { ok, type Result, refusal } from './result.ts';
// The commands that build sessions and the mod report through: a session bound, a claim given back, a report, an end.
import {
  failStep,
  releaseStep,
  shipStep,
  startStep,
} from './step-transitions.ts';
import type { Store } from './store.ts';
import type { StepId } from './vocabulary.ts';

const lines = (...parts: readonly string[]): string =>
  parts.filter((part) => part !== '').join('\n');

/** Binds the session the mod spawned to the step it claimed. */
export const markStarted = (
  store: Store,
  id: StepId,
  claimId: string,
  agentId: string,
): Result =>
  withStep(store, id, (step) =>
    saveStep(
      store,
      startStep(step, claimId, agentId),
      'session started',
      agentId,
    ),
  );

/** Gives back the claims whose sessions never started, such as when the spawn was denied. */
export const releaseClaims = (
  store: Store,
  claims: readonly { readonly step: StepId; readonly claimId: string }[],
  reason: string,
): Result =>
  ok(
    lines(
      ...claims.map(
        (claim) =>
          withStep(store, claim.step, (step) =>
            saveStep(
              store,
              releaseStep(step, claim.claimId),
              'released',
              reason,
            ),
          ).text,
      ),
    ),
  );

export type Report =
  | {
      readonly outcome: 'shipped';
      readonly commit: string;
      readonly summary: string;
    }
  | { readonly outcome: 'blocked'; readonly reason: string };

/** A shipped report completes its step only once origin/main holds the commit, so a later step builds on it. */
export const recordReport = async (
  deps: Pick<BuildDeps, 'store' | 'isOnMain'>,
  id: StepId,
  report: Report,
): Promise<Result> => {
  if (report.outcome === 'blocked') {
    return withStep(deps.store, id, (step) =>
      saveStep(
        deps.store,
        failStep(step, report.reason),
        'blocked',
        report.reason,
      ),
    );
  }
  if (!(await deps.isOnMain(report.commit))) {
    return refusal(
      `origin/main does not hold ${report.commit}. Push it with git push origin HEAD:main, then report again.`,
    );
  }
  return withStep(deps.store, id, (step) =>
    saveStep(
      deps.store,
      shipStep(step, report.commit, report.summary),
      'shipped',
      report.commit,
    ),
  );
};

/** A session that ends while its step still runs never reported, so the step fails. */
export const recordSessionEnd = (store: Store, agentId: string): Result =>
  store.transact(() => {
    const step = store
      .readSteps()
      .find(
        (candidate) =>
          candidate.status === 'running' && candidate.agentId === agentId,
      );
    if (step === undefined)
      return ok('No running step belongs to that session.');
    return saveStep(
      store,
      failStep(step, 'The session ended without a report.'),
      'session ended',
      agentId,
    );
  });

/** Fails each running step whose session is gone, such as after Claude Code restarts, and gives back stale claims. */
export const reconcile = (
  deps: Pick<BuildDeps, 'store' | 'now'>,
  liveAgentIds: readonly string[],
): Result => {
  releaseStaleClaims(deps);
  const lost = deps.store.transact(() =>
    deps.store
      .readSteps()
      .filter(
        (step) =>
          step.status === 'running' && !liveAgentIds.includes(step.agentId),
      )
      .map((step) => {
        saveStep(
          deps.store,
          failStep(step, `Its session is gone. Run /build retry ${step.id}.`),
          'session lost',
          '',
        );
        return step.id;
      }),
  );
  return ok(
    lost.length === 0
      ? 'Every running step has its session.'
      : `Lost the sessions of ${lost.join(', ')}.`,
  );
};
