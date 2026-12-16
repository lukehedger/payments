// The progress the Claude Code mod shows: one line above the prompt and a pane of detail.
import {
  buildGate,
  isDone,
  requiredInterviews,
  runnableSteps,
  type StepRecord,
  STEPS,
  stepGate,
} from './build-plan.ts';
import { type InterviewRecord, progressOf } from './interview.ts';
import { INTERVIEWS } from './interviews/index.ts';
import type { InterviewId, ProjectKind } from './vocabulary.ts';

export type Snapshot = {
  readonly kind: ProjectKind;
  readonly interviews: Readonly<Record<InterviewId, InterviewRecord>>;
  readonly isBuildStarted: boolean;
  readonly isAutoAdvance: boolean;
  readonly steps: readonly StepRecord[];
};

export type Display = { readonly band: string; readonly pane: string };

const interviewCell = (snapshot: Snapshot, id: InterviewId): string => {
  const record = snapshot.interviews[id];
  const { answered, total } = progressOf(INTERVIEWS[id], record, snapshot.kind);
  switch (record.status) {
    case 'complete':
      return 'complete';
    case 'not-started':
      return 'not started';
    case 'in-progress':
      return `${answered}/${total}`;
    case 'paused':
      return `paused ${answered}/${total}`;
    default: {
      const unhandled: never = record.status;
      throw new Error(`Unhandled interview status ${String(unhandled)}`);
    }
  }
};

/** A pending step that can start now reads as ready, so a person sees when to run `/build`. */
const stepCell = (step: StepRecord, snapshot: Snapshot): string => {
  switch (step.status) {
    case 'pending':
      return runnableSteps(snapshot.steps, snapshot.interviews, snapshot.kind)
        .map((runnable) => runnable.id)
        .includes(step.id)
        ? 'ready'
        : 'pending';
    case 'starting':
    case 'complete':
    case 'skipped':
    case 'failed':
      return step.status;
    case 'running':
      return step.prior?.state === 'open' ? 'addressing review' : 'running';
    case 'review':
      return 'in review';
    default: {
      const unhandled: never = step;
      throw new Error(`Unhandled step ${String(unhandled)}`);
    }
  }
};

const requiredOf = (snapshot: Snapshot): readonly InterviewId[] =>
  requiredInterviews(snapshot.kind);

const bandOf = (snapshot: Snapshot): string => {
  if (snapshot.isBuildStarted) {
    const done = snapshot.steps.filter(isDone).length;
    const cells = snapshot.steps.map(
      (step) => `${step.id} ${stepCell(step, snapshot)}`,
    );
    const auto = snapshot.isAutoAdvance ? ' auto' : '';
    return `arca build ${done}/${snapshot.steps.length}${auto} · ${cells.join(' · ')}`;
  }
  const required = requiredOf(snapshot);
  const done = required.filter(
    (id) => snapshot.interviews[id].status === 'complete',
  ).length;
  const cells = required.map((id) => `${id} ${interviewCell(snapshot, id)}`);
  return `arca interviews ${done}/${required.length} · ${cells.join(' · ')}`;
};

const interviewTable = (snapshot: Snapshot): string[] => [
  '| Interview | Status | Command |',
  '| --- | --- | --- |',
  ...requiredOf(snapshot).map((id) => {
    const status = snapshot.interviews[id].status;
    const action =
      status === 'not-started'
        ? 'start'
        : status === 'complete'
          ? 'redo'
          : 'resume';
    return `| ${INTERVIEWS[id].title} | ${interviewCell(snapshot, id)} | \`/interview ${action} ${id}\` |`;
  }),
];

const stepDetail = (step: StepRecord, snapshot: Snapshot): string => {
  if (step.status === 'review' && step.note !== undefined)
    return `${step.pullRequest} The last session on its review stopped: ${step.note}`;
  if (step.status === 'review' || step.status === 'complete')
    return step.pullRequest;
  if (step.status === 'failed' || step.status === 'skipped') return step.reason;
  if (step.status === 'running' && step.prior?.state === 'open')
    return step.prior.pullRequest;
  if (step.status === 'pending') {
    const gate = stepGate(step.id, snapshot.interviews, snapshot.kind);
    return gate.outcome === 'refused' ? gate.reason : '';
  }
  return '';
};

const stepTable = (snapshot: Snapshot): string[] => [
  '| Step | Depends on | Interviews | Status | Ticket | Detail |',
  '| --- | --- | --- | --- | --- | --- |',
  ...snapshot.steps.map((step) => {
    const dependencies = STEPS[step.id].dependsOn(snapshot.kind);
    const dependsOn = dependencies.length === 0 ? '-' : dependencies.join(', ');
    const needed = STEPS[step.id].interviews(snapshot.kind).join(', ');
    return `| ${STEPS[step.id].title} | ${dependsOn} | ${needed} | ${stepCell(step, snapshot)} | ${step.ticket ?? '-'} | ${stepDetail(step, snapshot)} |`;
  }),
];

const paneOf = (snapshot: Snapshot): string => {
  const gate = buildGate(snapshot.interviews, snapshot.kind);
  const remaining = requiredOf(snapshot).filter(
    (id) => snapshot.interviews[id].status !== 'complete',
  );
  const build = snapshot.isBuildStarted
    ? [
        '## Build plan',
        '',
        ...stepTable(snapshot),
        '',
        snapshot.isAutoAdvance
          ? 'Auto-advance is on: each step starts once it can. `/build auto off` waits for `/build` instead.'
          : 'Run `/build` to start the ready steps. `/build auto on` starts each step once it can.',
        '',
        '`/build retry <step>` runs a failed step again. `/build address <step>` answers the review on an open pull request. `/build redo <step>` refines a done step. `/build skip <step> <reason>` marks a step a person built. `/build merged <step>` completes a step whose merge the plugin cannot see.',
      ]
    : [
        '## Build',
        gate.outcome === 'refused'
          ? gate.reason
          : remaining.length === 0
            ? 'Every interview is complete. Run `/build start`.'
            : `Ready to start: ${gate.value.join(', ')}. Run \`/build start\`.`,
      ];
  return [
    `## Interviews (${snapshot.kind})`,
    'Complete them in any order.',
    '',
    ...interviewTable(snapshot),
    '',
    ...build,
  ].join('\n');
};

export const displayOf = (snapshot: Snapshot): Display => ({
  band: bandOf(snapshot),
  pane: paneOf(snapshot),
});
