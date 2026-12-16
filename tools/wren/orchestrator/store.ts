// The durable record of the interviews and the build, in one SQLite file shared by every worktree.
import { constants, Database } from 'bun:sqlite';
import { z } from 'zod';
import type { StepRecord } from './build-plan.ts';
import { type Answers, type InterviewRecord, notStarted } from './interview.ts';
import { INTERVIEWS } from './interviews/index.ts';
import { columnsOf, stepFromRow, stepRowSchema } from './step-rows.ts';
import {
  INTERVIEW_STATUSES,
  type InterviewId,
  STEP_IDS,
  type StepId,
} from './vocabulary.ts';

const SCHEMA_VERSION = 3;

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
  base_sha256 text,
  written_at text not null,
  primary key (interview_id, path)
);
create table if not exists build (
  id integer primary key check (id = 1),
  started_at text not null,
  armed_at text,
  auto_since text
);
create table if not exists steps (
  id text primary key,
  status text not null,
  attempt integer not null,
  agent_id text,
  claim_id text,
  claimed_at text,
  pull_request text,
  summary text,
  prior_state text,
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

const outputRowSchema = z
  .object({ path: z.string(), sha256: z.string(), base_sha256: optional })
  .transform((row) => ({
    path: row.path,
    sha256: row.sha256,
    baseSha256: row.base_sha256,
  }));

const buildRowSchema = z.object({
  started_at: z.string(),
  armed_at: optional,
  auto_since: optional,
});

const columnRowSchema = z.object({ name: z.string() });

/** An output as an interview wrote it. The base is the version on origin/main that it replaces, if any. */
export type Output = z.output<typeof outputRowSchema>;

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
  /** The answers of the attempt that last completed, which may be an earlier attempt than the current one. */
  readonly readCompletedAnswers: (id: InterviewId) => Answers;
  readonly readBuildStart: () => string | undefined;
  readonly startBuild: (steps: readonly StepId[]) => void;
  /** A started build spawns no session until it is armed, so the ticket offer is answered first. */
  readonly isBuildArmed: () => boolean;
  readonly armBuild: () => void;
  /** Whether the periodic tick starts each step once it can, rather than waiting for `/build`. */
  readonly isAutoAdvance: () => boolean;
  readonly setAutoAdvance: (isOn: boolean) => void;
  /** Runs `work` in one immediate transaction, so no other process writes between its reads and its writes. */
  readonly transact: <Value>(work: () => Value) => Value;
  readonly readSteps: () => readonly StepRecord[];
  readonly writeStep: (step: StepRecord) => void;
  readonly log: (entry: TranscriptEntry) => void;
  readonly close: () => void;
};

/** Brings an older database up to this schema. It runs in one immediate transaction, so two processes never both add a column. */
const migrate = (database: Database, path: string): void => {
  const readVersion = (): number =>
    z
      .object({ user_version: z.number() })
      .parse(database.query('pragma user_version').get()).user_version;
  const version = readVersion();
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `${path} was written by a newer orchestrator (schema ${version}).`,
    );
  }
  if (version === SCHEMA_VERSION) return;
  database
    .transaction(() => {
      if (readVersion() === SCHEMA_VERSION) return;
      database.run(SCHEMA);
      // An older database predates these columns, and `create table if not exists` leaves its tables as they were.
      const addColumn = (table: string, column: string): void => {
        const columns = database
          .query(`pragma table_info(${table})`)
          .all()
          .map((row) => columnRowSchema.parse(row).name);
        if (!columns.includes(column))
          database.run(`alter table ${table} add column ${column} text`);
      };
      addColumn('outputs', 'base_sha256');
      addColumn('build', 'armed_at');
      addColumn('build', 'auto_since');
      for (const column of ['claim_id', 'claimed_at', 'prior_state'])
        addColumn('steps', column);
      database.run(`pragma user_version = ${SCHEMA_VERSION}`);
    })
    .immediate();
};

export const openStore = (path: string, now: () => string): Store => {
  const database = new Database(path, { create: true, strict: true });
  // Several CLI processes open the file at once, so each waits for a lock rather than failing on it.
  database.run('pragma busy_timeout = 5000');
  // The last connection to close would delete the WAL files while another process opens them.
  database.fileControl(constants.SQLITE_FCNTL_PERSIST_WAL, 1);
  database.run('pragma journal_mode = wal');
  migrate(database, path);

  const log = (entry: TranscriptEntry): void => {
    database
      .query(
        'insert into transcript (at, subject, kind, detail) values ($at, $subject, $kind, $detail)',
      )
      .run({ at: now(), ...entry });
  };

  const readAnswers = (id: InterviewId, attempt: number): Answers =>
    Object.fromEntries(
      database
        .query(
          'select question_id, answer from answers where interview_id = $id and attempt = $attempt',
        )
        .all({ id, attempt })
        .map((row) => answerRowSchema.parse(row))
        .map((answer) => [answer.question_id, answer.answer]),
    );

  const readInterview = (id: InterviewId): InterviewRecord => {
    const row = database
      .query('select * from interviews where id = $id')
      .get({ id });
    if (row === null) return notStarted(id, INTERVIEWS[id]);
    const parsed = interviewRowSchema.parse(row);
    return {
      id,
      status: parsed.status,
      scriptVersion: parsed.script_version,
      attempt: parsed.attempt,
      answers: readAnswers(id, parsed.attempt),
    };
  };

  const readCompletedAnswers = (id: InterviewId): Answers => {
    const row = database
      .query(
        'select max(attempt) as attempt from outputs where interview_id = $id',
      )
      .get({ id });
    const completed = z
      .object({ attempt: z.number().int().nullable() })
      .parse(row).attempt;
    return completed === null ? {} : readAnswers(id, completed);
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
            `insert into outputs (interview_id, path, attempt, sha256, base_sha256, written_at)
           values ($id, $path, $attempt, $sha256, $baseSha256, $at)`,
          )
          .run({
            id,
            attempt,
            path: output.path,
            sha256: output.sha256,
            baseSha256: output.baseSha256 ?? null,
            at: now(),
          });
      }
    },
  );

  const writeStep = (step: StepRecord): void => {
    database
      .query(
        `insert into steps (id, status, attempt, agent_id, claim_id, claimed_at, pull_request, summary, prior_state, reason, ticket, updated_at)
         values ($id, $status, $attempt, $agentId, $claimId, $claimedAt, $pullRequest, $summary, $priorState, $reason, $ticket, $at)
         on conflict (id) do update set status = $status, attempt = $attempt, agent_id = $agentId, claim_id = $claimId,
           claimed_at = $claimedAt, pull_request = $pullRequest, summary = $summary, prior_state = $priorState,
           reason = $reason, ticket = $ticket, updated_at = $at`,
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

  const readBuild = (): z.infer<typeof buildRowSchema> | undefined => {
    const row = database
      .query('select started_at, armed_at, auto_since from build where id = 1')
      .get();
    return row === null ? undefined : buildRowSchema.parse(row);
  };

  return {
    readInterview,
    writeInterview,
    writeOutputs,
    readOutputs: (id) =>
      database
        .query(
          'select path, sha256, base_sha256 from outputs where interview_id = $id order by path',
        )
        .all({ id })
        .map((row) => outputRowSchema.parse(row)),
    readCompletedAnswers,
    readBuildStart: () => readBuild()?.started_at,
    startBuild,
    isBuildArmed: () => readBuild()?.armed_at !== undefined,
    armBuild: () => {
      database
        .query(
          'update build set armed_at = coalesce(armed_at, $at) where id = 1',
        )
        .run({ at: now() });
    },
    isAutoAdvance: () => readBuild()?.auto_since !== undefined,
    setAutoAdvance: (isOn) => {
      database
        .query(
          'update build set auto_since = case when $isOn then coalesce(auto_since, $at) end where id = 1',
        )
        .run({ isOn: isOn ? 1 : 0, at: now() });
    },
    transact: (work) => database.transaction(work).immediate(),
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
