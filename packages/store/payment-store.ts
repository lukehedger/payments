import type { EventLog } from './event-sourcing.ts';

// The entries the first event of a payment opens beside its stream, so the store can serve the secondary access patterns.
export type PaymentIndex = {
  readonly orderId: string;
  readonly initiatedAt: string;
  readonly transferReference: string | undefined;
};

export type IdempotencyRecord = {
  readonly paymentId: string;
  readonly requestHash: string;
};

export type IdempotencyClaim =
  | { readonly outcome: 'claimed' }
  | { readonly outcome: 'held'; readonly record: IdempotencyRecord };

// A stream id is a payment id. An append that opens a stream also writes its index entries, in the same conditional write.
export type PaymentStore<Event> = EventLog<Event> & {
  // Sorted by the time each payment was initiated.
  readonly findPaymentsOfOrder: (orderId: string) => Promise<readonly string[]>;
  readonly findPaymentOfTransfer: (
    transferReference: string,
  ) => Promise<string | undefined>;
  // Put-if-absent. A record lives for IDEMPOTENCY_RECORD_TTL_MS, then the key is free again.
  readonly claimIdempotencyKey: (
    key: string,
    record: IdempotencyRecord,
  ) => Promise<IdempotencyClaim>;
};

export type PaymentStoreDeps<Event> = {
  readonly clock: () => Date;
  readonly indexOf: (event: Event) => PaymentIndex | undefined;
};

export const IDEMPOTENCY_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
