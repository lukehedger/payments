// if: event-sourcing
export type {
  Append,
  AppendResult,
  EventLog,
  EventStream,
  InMemoryEventLogDeps,
  StoredEvent,
} from './event-sourcing.ts';
export { createInMemoryEventLog } from './event-sourcing.ts';
// if: crud
export type {
  ExpectedRecord,
  InMemoryRecordStoreDeps,
  RecordStore,
  StatusRecord,
  StoredRecord,
  WriteResult,
} from './crud.ts';
export { createInMemoryRecordStore } from './crud.ts';
// end
