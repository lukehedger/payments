import {
  type BuildDeps,
  saveStep,
  withClaims,
  withStep,
} from './build-commands.ts';
// The build commands a person runs when a step needs more than the plan's happy path: a retry, a redo, a step built
// by hand and the choice to start steps without `/build`.
import { downstreamOf } from './build-plan.ts';
import { ok, type Result, refusal } from './result.ts';
import { redoStep, retryStep, skipStep } from './step-transitions.ts';
import type { StepId } from './vocabulary.ts';

/** Applies a step change, then claims the steps it let start. */
const thenClaim = (
  deps: BuildDeps,
  changed: Result,
): Promise<Result> | Result =>
  changed.exitCode === 0 ? withClaims(deps, changed.text) : changed;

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

/** Runs a complete or skipped step again from origin/main, as work that refines what it pushed. */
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
