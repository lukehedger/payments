// if: event-sourcing
export type {
  Decision,
  EventSourcedCommand,
  EventSourcedGate,
  EventSourcedGateDeps,
  EventSourcedResult,
} from './event-sourcing.ts';
export { createEventSourcedGate } from './event-sourcing.ts';
// if: crud
export type {
  RecordCommand,
  RecordGate,
  RecordGateDeps,
  RecordResult,
  Transition,
} from './crud.ts';
export { createRecordGate } from './crud.ts';
// end
