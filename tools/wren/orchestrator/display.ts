// The progress the Claude Code mod shows: one line above the prompt and a pane of detail.
import { buildGate, type StepRecord, STEPS } from './build-plan.ts';
import { type InterviewRecord, isRequired, progressOf } from './interview.ts';
import { INTERVIEWS } from './interviews/index.ts';
import {
  INTERVIEW_IDS,
  type InterviewId,
  type ProjectKind,
} from './vocabulary.ts';

export type Snapshot = {
  readonly kind: ProjectKind;
  readonly interviews: Readonly<Record<InterviewId, InterviewRecord>>;
  readonly isBuildStarted: boolean;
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

const stepCell = (step: StepRecord): string => {
  switch (step.status) {
    case 'pending':
    case 'running':
    case 'complete':
    case 'failed':
      return step.status;
    case 'review':
      return 'in review';
    default: {
      const unhandled: never = step;
      throw new Error(`Unhandled step ${String(unhandled)}`);
    }
  }
};

const requiredOf = (snapshot: Snapshot): readonly InterviewId[] =>
  INTERVIEW_IDS.filter((id) => isRequired(INTERVIEWS[id], snapshot.kind));

const bandOf = (snapshot: Snapshot): string => {
  if (snapshot.isBuildStarted) {
    const done = snapshot.steps.filter(
      (step) => step.status === 'complete',
    ).length;
    const cells = snapshot.steps.map((step) => `${step.id} ${stepCell(step)}`);
    return `arca build ${done}/${snapshot.steps.length} · ${cells.join(' · ')}`;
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

const stepDetail = (step: StepRecord): string => {
  if (step.status === 'review' || step.status === 'complete')
    return step.pullRequest;
  if (step.status === 'failed') return step.reason;
  return '';
};

const stepTable = (snapshot: Snapshot): string[] => [
  '| Step | Depends on | Status | Ticket | Detail |',
  '| --- | --- | --- | --- | --- |',
  ...snapshot.steps.map((step) => {
    const dependencies = STEPS[step.id].dependsOn(snapshot.kind);
    const dependsOn = dependencies.length === 0 ? '-' : dependencies.join(', ');
    return `| ${STEPS[step.id].title} | ${dependsOn} | ${stepCell(step)} | ${step.ticket ?? '-'} | ${stepDetail(step)} |`;
  }),
];

const paneOf = (snapshot: Snapshot): string => {
  const gate = buildGate(snapshot.interviews, snapshot.kind);
  const build = snapshot.isBuildStarted
    ? [
        '## Build plan',
        '',
        ...stepTable(snapshot),
        '',
        'Run `/build` to continue the plan once a pull request merges. Run `/build retry <step>` for a failed step.',
      ]
    : [
        '## Build',
        gate.outcome === 'refused'
          ? gate.reason
          : 'Every interview is complete. Run `/build start`.',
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
