import type {
  Append,
  AppendResult,
  EventStream,
  StoredEvent,
} from './event-sourcing.ts';
import {
  IDEMPOTENCY_RECORD_TTL_MS,
  type IdempotencyClaim,
  type IdempotencyRecord,
  type PaymentStore,
  type PaymentStoreDeps,
} from './payment-store.ts';

type HeldRecord = IdempotencyRecord & { readonly expiresAt: number };

// Nothing awaits between a check and its write, so each method is atomic like a conditional write.
export const createInMemoryPaymentStore = <Event>(
  deps: PaymentStoreDeps<Event>,
): PaymentStore<Event> => {
  const streams = new Map<string, EventStream<Event>>();
  const orders = new Map<string, readonly { id: string; at: string }[]>();
  const transfers = new Map<string, string>();
  const idempotency = new Map<string, HeldRecord>();
  const emptyStream: EventStream<Event> = { version: 0, events: [] };

  const read = async (paymentId: string): Promise<EventStream<Event>> =>
    streams.get(paymentId) ?? emptyStream;

  const append = async (
    paymentId: string,
    { expectedVersion, idempotencyKey, events }: Append<Event>,
  ): Promise<AppendResult> => {
    if (events.length === 0) {
      return { outcome: 'appended', version: expectedVersion };
    }
    const current = streams.get(paymentId) ?? emptyStream;
    if (current.version !== expectedVersion) return { outcome: 'conflict' };
    const [first] = events;
    const index =
      expectedVersion === 0 && first !== undefined
        ? deps.indexOf(first)
        : undefined;
    const reference = index?.transferReference;
    if (reference !== undefined && transfers.has(reference)) {
      return { outcome: 'conflict' };
    }

    const recordedAt = deps.clock().toISOString();
    const appended: StoredEvent<Event>[] = events.map((event, position) => ({
      sequence: expectedVersion + position + 1,
      recordedAt,
      idempotencyKey,
      event,
    }));
    const version = expectedVersion + events.length;
    streams.set(paymentId, {
      version,
      events: [...current.events, ...appended],
    });
    if (index !== undefined) {
      const ofOrder = orders.get(index.orderId) ?? [];
      orders.set(index.orderId, [
        ...ofOrder,
        { id: paymentId, at: index.initiatedAt },
      ]);
    }
    if (reference !== undefined) transfers.set(reference, paymentId);

    return { outcome: 'appended', version };
  };

  const findPaymentsOfOrder = async (
    orderId: string,
  ): Promise<readonly string[]> =>
    [...(orders.get(orderId) ?? [])]
      .sort((left, right) => left.at.localeCompare(right.at))
      .map(({ id }) => id);

  const findPaymentOfTransfer = async (
    transferReference: string,
  ): Promise<string | undefined> => transfers.get(transferReference);

  const claimIdempotencyKey = async (
    key: string,
    record: IdempotencyRecord,
  ): Promise<IdempotencyClaim> => {
    const now = deps.clock().getTime();
    const held = idempotency.get(key);
    if (held !== undefined && held.expiresAt > now) {
      const { paymentId, requestHash } = held;
      return { outcome: 'held', record: { paymentId, requestHash } };
    }
    idempotency.set(key, {
      ...record,
      expiresAt: now + IDEMPOTENCY_RECORD_TTL_MS,
    });

    return { outcome: 'claimed' };
  };

  return {
    read,
    append,
    findPaymentsOfOrder,
    findPaymentOfTransfer,
    claimIdempotencyKey,
  };
};
