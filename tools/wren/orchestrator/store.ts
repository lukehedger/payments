// The durable record of the interviews and the build, in one SQLite file shared by every worktree.
import { Database } from 'bun:sqlite';
import { z } from 'zod';
import type { StepRecord } from './build-plan.ts';
import { type InterviewRecord, notStarted } from './interview.ts';
import { INTERVIEWS } from './interviews/index.ts';
import {
  INTERVIEW_STATUSES,
  type InterviewId,
  STEP_IDS,
  STEP_STATUSES,
  type StepId,
} from './vocabulary.ts';

const SCHEMA_VERSION = 1;

const SCHEMA = `
create table if not exists interviews (
  id text primary key,
  status text not null,
  script_version integer not null,
  attempt integer not null,
  updated_at text not null
);
create table if not exists answers (
  interview_id text not null,
  attempt integer not null,
  question_id text not null,
  answer text not null,
  answered_at text not null,
  primary key (interview_id, attempt, question_id)
);
create table if not exists outputs (
  interview_id text not null,
  path text not null,
  attempt integer not null,
  sha256 text not null,
  written_at text not null,
  primary key (interview_id, path)
);
create table if not exists build (
  id integer primary key check (id = 1),
  started_at text not null
);
create table if not exists steps (
  id text primary key,
  status text not null,
  attempt integer not null,
  agent_id text,
  pull_request text,
  summary text,
  reason text,
  ticket text,
  updated_at text not null
);
create table if not exists transcript (
  id integer primary key autoincrement,
  at text not null,
  subject text not null,
  kind text not null,
  detail text not null
);
`;

const interviewRowSchema = z.object({
  status: z.enum(INTERVIEW_STATUSES),
  script_version: z.number().int(),
  attempt: z.number().int().positive(),
});

const answerRowSchema = z.object({
  question_id: z.string(),
  answer: z.string(),
});

const optional = z
  .string()
  .nullable()
  .transform((value) => value ?? undefined);

const stepRowSchema = z.object({
  id: z.enum(STEP_IDS),
  status: z.enum(STEP_STATUSES),
  attempt: z.number().int().positive(),
  agent_id: optional,
  pull_request: optional,
  summary: optional,
  reason: optional,
  ticket: optional,
});

const outputRowSchema = z.object({ path: z.string(), sha256: z.string() });

const buildRowSchema = z.object({ started_at: z.string() });

export type Output = z.infer<typeof outputRowSchema>;

/** One entry of the append-only transcript: an answer, a status change or a report. */
export type TranscriptEntry = {
  readonly subject: InterviewId | StepId | 'build';
  readonly kind: string;
  readonly detail: string;
};

export type Store = {
  readonly readInterview: (id: InterviewId) => InterviewRecord;
  readonly writeInterview: (record: InterviewRecord) => void;
  readonly writeOutputs: (
    id: InterviewId,
    attempt: number,
    outputs: readonly Output[],
  ) => void;
  readonly readOutputs: (id: InterviewId) => readonly Output[];
  readonly readBuildStart: () => string | undefined;
  readonly startBuild: (steps: readonly StepId[]) => void;
  readonly readSteps: () => readonly StepRecord[];
  readonly writeStep: (step: StepRecord) => void;
  readonly log: (entry: TranscriptEntry) => void;
  readonly close: () => void;
};

const stepFromRow = (row: z.infer<typeof stepRowSchema>): StepRecord => {
  const common = {
    id: row.id,
    attempt: row.attempt,
    ...(row.ticket === undefined ? {} : { ticket: row.ticket }),
  };
  const missing = (field: string): never => {
    throw new Error(
      `The ${row.id} step is ${row.status} but its row has no ${field}.`,
    );
  };
  switch (row.status) {
    case 'pending':
      return { ...common, status: 'pending' };
    case 'running':
      return {
        ...common,
        status: 'running',
        agentId: row.agent_id ?? missing('agent_id'),
      };
    case 'review':
    case 'complete':
      return {
        ...common,
        status: row.status,
        pullRequest: row.pull_request ?? missing('pull_request'),
        summary: row.summary ?? '',
      };
    case 'failed':
      return {
        ...common,
        status: 'failed',
        reason: row.reason ?? missing('reason'),
      };
    default: {
      const unhandled: never = row.status;
      throw new Error(`Unhandled step status ${String(unhandled)}`);
    }
  }
};

const columnsOf = (step: StepRecord) => ({
  agentId: step.status === 'running' ? step.agentId : null,
  pullRequest:
    step.status === 'review' || step.status === 'complete'
      ? step.pullRequest
      : null,
  summary:
    step.status === 'review' || step.status === 'complete'
      ? step.summary
      : null,
  reason: step.status === 'failed' ? step.reason : null,
});

export const openStore = (path: string, now: () => string): Store => {
  const database = new Database(path, { create: true, strict: true });
  database.run('pragma journal_mode = wal');
  database.run('pragma busy_timeout = 5000');
  database.run(SCHEMA);
  const version = z
    .object({ user_version: z.number() })
    .parse(database.query('pragma user_version').get());
  if (version.user_version > SCHEMA_VERSION) {
    throw new Error(
      `${path} was written by a newer orchestrator (schema ${version.user_version}).`,
    );
  }
  database.run(`pragma user_version = ${SCHEMA_VERSION}`);

  const log = (entry: TranscriptEntry): void => {
    database
      .query(
        'insert into transcript (at, subject, kind, detail) values ($at, $subject, $kind, $detail)',
      )
      .run({ at: now(), ...entry });
  };

  const readInterview = (id: InterviewId): InterviewRecord => {
    const row = database
      .query('select * from interviews where id = $id')
      .get({ id });
    if (row === null) return notStarted(id, INTERVIEWS[id]);
    const parsed = interviewRowSchema.parse(row);
    const answers = database
      .query(
        'select question_id, answer from answers where interview_id = $id and attempt = $attempt',
      )
      .all({ id, attempt: parsed.attempt })
      .map((answer) => answerRowSchema.parse(answer));
    return {
      id,
      status: parsed.status,
      scriptVersion: parsed.script_version,
      attempt: parsed.attempt,
      answers: Object.fromEntries(
        answers.map((answer) => [answer.question_id, answer.answer]),
      ),
    };
  };

  const writeInterview = database.transaction((record: InterviewRecord) => {
    const at = now();
    database
      .query(
        `insert into interviews (id, status, script_version, attempt, updated_at)
         values ($id, $status, $scriptVersion, $attempt, $at)
         on conflict (id) do update set status = $status, script_version = $scriptVersion, attempt = $attempt, updated_at = $at`,
      )
      .run({
        id: record.id,
        status: record.status,
        scriptVersion: record.scriptVersion,
        attempt: record.attempt,
        at,
      });
    database
      .query(
        'delete from answers where interview_id = $id and attempt = $attempt',
      )
      .run({ id: record.id, attempt: record.attempt });
    for (const [questionId, answer] of Object.entries(record.answers)) {
      database
        .query(
          `insert into answers (interview_id, attempt, question_id, answer, answered_at)
           values ($id, $attempt, $questionId, $answer, $at)`,
        )
        .run({
          id: record.id,
          attempt: record.attempt,
          questionId,
          answer,
          at,
        });
    }
  });

  const writeOutputs = database.transaction(
    (id: InterviewId, attempt: number, outputs: readonly Output[]) => {
      database
        .query('delete from outputs where interview_id = $id')
        .run({ id });
      for (const output of outputs) {
        database
          .query(
            `insert into outputs (interview_id, path, attempt, sha256, written_at)
           values ($id, $path, $attempt, $sha256, $at)`,
          )
          .run({ id, attempt, ...output, at: now() });
      }
    },
  );

  const writeStep = (step: StepRecord): void => {
    database
      .query(
        `insert into steps (id, status, attempt, agent_id, pull_request, summary, reason, ticket, updated_at)
         values ($id, $status, $attempt, $agentId, $pullRequest, $summary, $reason, $ticket, $at)
         on conflict (id) do update set status = $status, attempt = $attempt, agent_id = $agentId,
           pull_request = $pullRequest, summary = $summary, reason = $reason, ticket = $ticket, updated_at = $at`,
      )
      .run({
        id: step.id,
        status: step.status,
        attempt: step.attempt,
        ticket: step.ticket ?? null,
        ...columnsOf(step),
        at: now(),
      });
  };

  const startBuild = database.transaction((steps: readonly StepId[]) => {
    database
      .query('insert or ignore into build (id, started_at) values (1, $at)')
      .run({ at: now() });
    for (const id of steps) {
      database
        .query(
          `insert or ignore into steps (id, status, attempt, updated_at) values ($id, 'pending', 1, $at)`,
        )
        .run({ id, at: now() });
    }
  });

  return {
    readInterview,
    writeInterview,
    writeOutputs,
    readOutputs: (id) =>
      database
        .query(
          'select path, sha256 from outputs where interview_id = $id order by path',
        )
        .all({ id })
        .map((row) => outputRowSchema.parse(row)),
    readBuildStart: () => {
      const row = database
        .query('select started_at from build where id = 1')
        .get();
      return row === null ? undefined : buildRowSchema.parse(row).started_at;
    },
    startBuild,
    readSteps: () => {
      const rows = database
        .query('select * from steps')
        .all()
        .map((row) => stepRowSchema.parse(row));
      return STEP_IDS.flatMap((id) =>
        rows.filter((row) => row.id === id).map(stepFromRow),
      );
    },
    writeStep,
    log,
    close: () => database.close(),
  };
};
