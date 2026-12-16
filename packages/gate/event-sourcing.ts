import type { EventLog, StoredEvent } from '@payments/store';

export type Decision<Event, Rejection> =
  | { readonly outcome: 'approved'; readonly events: readonly Event[] }
  | { readonly outcome: 'rejected'; readonly rejection: Rejection };

export type EventSourcedGateDeps<State, Command, Event, Rejection> = {
  readonly eventLog: EventLog<Event>;
  readonly initialState: State;
  readonly decide: (
    state: State,
    command: Command,
  ) => Decision<Event, Rejection>;
  readonly evolve: (state: State, event: Event) => State;
};

export type EventSourcedCommand<Command> = {
  readonly streamId: string;
  readonly command: Command;
  // A key the stream already holds makes the command a no-op, so a retry appends nothing.
  readonly idempotencyKey?: string;
};

export type EventSourcedResult<State, Event, Rejection> =
  | {
      readonly outcome: 'approved';
      readonly state: State;
      readonly events: readonly Event[];
    }
  // The events carry what the first command with the key appended, such as a generated id.
  | {
      readonly outcome: 'replayed';
      readonly state: State;
      readonly events: readonly Event[];
    }
  | { readonly outcome: 'rejected'; readonly rejection: Rejection }
  | { readonly outcome: 'conflict' };

export type EventSourcedGate<State, Command, Event, Rejection> = {
  readonly apply: (
    input: EventSourcedCommand<Command>,
  ) => Promise<EventSourcedResult<State, Event, Rejection>>;
  readonly load: (streamId: string) => Promise<State | undefined>;
  // The event at a sequence and the state once it applied, so an effect sees the state its event produced.
  readonly loadEvent: (
    streamId: string,
    sequence: number,
  ) => Promise<{ readonly event: Event; readonly state: State } | undefined>;
};

export const createEventSourcedGate = <State, Command, Event, Rejection>(
  deps: EventSourcedGateDeps<State, Command, Event, Rejection>,
): EventSourcedGate<State, Command, Event, Rejection> => {
  const project = (state: State, events: readonly Event[]): State =>
    events.reduce((current, event) => deps.evolve(current, event), state);

  const replay = (stored: readonly StoredEvent<Event>[]): State =>
    project(
      deps.initialState,
      stored.map(({ event }) => event),
    );

  const load = async (streamId: string): Promise<State | undefined> => {
    const stream = await deps.eventLog.read(streamId);
    if (stream.events.length === 0) return undefined;

    return replay(stream.events);
  };

  const apply = async ({
    streamId,
    command,
    idempotencyKey,
  }: EventSourcedCommand<Command>): Promise<
    EventSourcedResult<State, Event, Rejection>
  > => {
    const stream = await deps.eventLog.read(streamId);
    const state = replay(stream.events);

    const replayed =
      idempotencyKey === undefined
        ? []
        : stream.events.filter(
            (stored) => stored.idempotencyKey === idempotencyKey,
          );
    if (replayed.length > 0) {
      return {
        outcome: 'replayed',
        state,
        events: replayed.map(({ event }) => event),
      };
    }

    const decision = deps.decide(state, command);
    if (decision.outcome === 'rejected') return decision;

    // Projecting runs the core's assertions on the new state, so an event that breaks one is never appended.
    const next = project(state, decision.events);

    // A conflict means the decision was made on stale state. The caller may retry.
    const appended = await deps.eventLog.append(streamId, {
      expectedVersion: stream.version,
      idempotencyKey,
      events: decision.events,
    });
    if (appended.outcome === 'conflict') return appended;

    return { outcome: 'approved', state: next, events: decision.events };
  };

  const loadEvent = async (
    streamId: string,
    sequence: number,
  ): Promise<{ readonly event: Event; readonly state: State } | undefined> => {
    const stream = await deps.eventLog.read(streamId);
    const through = stream.events.filter(
      (stored) => stored.sequence <= sequence,
    );
    const stored = through.at(-1);
    if (stored === undefined || stored.sequence !== sequence) return undefined;

    return { event: stored.event, state: replay(through) };
  };

  return { apply, load, loadEvent };
};
