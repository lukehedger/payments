import {
  type BuildDeps,
  saveStep,
  withClaims,
  withStep,
} from './build-commands.ts';
// The build commands a person runs when a step needs more than the plan's happy path: a merge the plugin cannot see,
// a retry, a redo, a step built by hand, review feedback and the choice to start steps without `/build`.
import { downstreamOf, STEPS, stepState } from './build-plan.ts';
import { revisionPrompt } from './builder.ts';
import { ok, type Result, refusal } from './result.ts';
import {
  addressStep,
  mergeStep,
  redoStep,
  retryStep,
  skipStep,
} from './step-transitions.ts';
import type { StepId } from './vocabulary.ts';

/** Applies a step change, then claims the steps it let start. */
const thenClaim = (
  deps: BuildDeps,
  changed: Result,
): Promise<Result> | Result =>
  changed.exitCode === 0 ? withClaims(deps, changed.text) : changed;

export const confirmMerge = (deps: BuildDeps, id: StepId) =>
  thenClaim(
    deps,
    withStep(deps.store, id, (step) =>
      saveStep(deps.store, mergeStep(step), 'merged', 'confirmed by the user'),
    ),
  );

export const retry = (deps: BuildDeps, id: StepId) =>
  thenClaim(
    deps,
    withStep(deps.store, id, (step) =>
      saveStep(
        deps.store,
        retryStep(step),
        'retried',
        `attempt ${step.attempt + 1}`,
      ),
    ),
  );

/** Names the later steps that already built on this one, since a redo may reach them too. */
const downstreamNote = (deps: BuildDeps, id: StepId): string => {
  const built = deps.store
    .readSteps()
    .filter(
      (step) =>
        downstreamOf(id, deps.kind).includes(step.id) &&
        step.status !== 'pending',
    )
    .map((step) => `${step.id} (${step.status})`);
  return built.length === 0
    ? ''
    : ` These steps already built on it: ${built.join(', ')}. Run /build redo for each one the change reaches.`;
};

/** Runs a complete or skipped step again from origin/main, as work that refines what merged. */
export const redo = (deps: BuildDeps, id: StepId) =>
  thenClaim(
    deps,
    withStep(deps.store, id, (step) => {
      const saved = saveStep(
        deps.store,
        redoStep(step),
        'redone',
        `attempt ${step.attempt + 1}`,
      );
      return saved.exitCode === 0
        ? ok(`${saved.text}${downstreamNote(deps, id)}`)
        : saved;
    }),
  );

/** Marks a step a person built, so the steps that depend on it can start. */
export const skip = (deps: BuildDeps, id: StepId, reason: string) =>
  thenClaim(
    deps,
    withStep(deps.store, id, (step) =>
      saveStep(deps.store, skipStep(step, reason), 'skipped', reason),
    ),
  );

/** Claims a step in review for a session that addresses the feedback on its open pull request. */
export const address = async (deps: BuildDeps, id: StepId): Promise<Result> => {
  const step = deps.store.readSteps().find((candidate) => candidate.id === id);
  if (step === undefined)
    return refusal(`The build plan has no ${id} step. Run /build start first.`);
  if (step.status !== 'review') {
    return refusal(
      `${stepState(step)}. Only a step in review has a pull request to address.`,
    );
  }
  const view = await deps.viewPullRequest(step.pullRequest);
  if (view === undefined)
    return refusal(`gh could not read ${step.pullRequest}.`);
  if (view.state !== 'open') {
    return refusal(
      `${step.pullRequest} is ${view.state}. Run /build to sync it.`,
    );
  }
  if (view.remote === undefined) {
    return refusal(
      `${step.pullRequest} comes from a fork that no longer exists, so no session can push to its branch.`,
    );
  }
  const claimId = deps.newClaimId();
  const claimed = withStep(deps.store, id, (current) =>
    saveStep(
      deps.store,
      addressStep(current, claimId, deps.now()),
      'addressing',
      step.pullRequest,
    ),
  );
  if (claimed.exitCode !== 0) return claimed;
  return ok('', {
    claims: [
      {
        step: id,
        claimId,
        description: `Address review on ${STEPS[id].title.toLowerCase()}`,
        prompt: revisionPrompt(step, step.pullRequest, {
          branch: view.branch,
          remote: view.remote,
        }),
      },
    ],
  });
};

/** Starts each step once it can, from the periodic tick, or waits for `/build`. */
export const setAutoAdvance = (
  deps: BuildDeps,
  isOn: boolean,
): Promise<Result> | Result => {
  if (deps.store.readBuildStart() === undefined)
    return refusal('The build has not started. Run /build start first.');
  deps.store.setAutoAdvance(isOn);
  deps.store.log({
    subject: 'build',
    kind: 'auto',
    detail: isOn ? 'on' : 'off',
  });
  if (!isOn)
    return ok(
      'Auto-advance is off. Run /build to start the steps that are ready.',
    );
  const message = 'Auto-advance is on. The build starts each step once it can.';
  return deps.store.isBuildArmed() ? withClaims(deps, message) : ok(message);
};
