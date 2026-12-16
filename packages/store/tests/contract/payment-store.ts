import { describe, expect, test } from 'bun:test';
import type {
  PaymentIndex,
  PaymentStore,
  PaymentStoreDeps,
} from '../../index.ts';
import { describeEventLogContract } from './event-log.ts';

export type OpenedEvent = {
  readonly type: 'opened';
  readonly orderId: string;
  readonly initiatedAt: string;
  readonly transferReference?: string;
};
export type ContractPaymentEvent =
  | OpenedEvent
  | { readonly type: 'incremented'; readonly by: number };

export const indexOf = (
  event: ContractPaymentEvent,
): PaymentIndex | undefined =>
  event.type === 'opened'
    ? {
        orderId: event.orderId,
        initiatedAt: event.initiatedAt,
        transferReference: event.transferReference,
      }
    : undefined;

export type PaymentStoreContractDeps = {
  readonly createStore: <Event>(
    deps: PaymentStoreDeps<Event>,
  ) => PaymentStore<Event>;
  // A real table outlives one run, so each test needs ids no earlier run wrote.
  readonly newId: () => string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const START = new Date('2026-01-01T00:00:00.000Z');

const open = (
  store: PaymentStore<ContractPaymentEvent>,
  paymentId: string,
  event: OpenedEvent,
) =>
  store.append(paymentId, {
    expectedVersion: 0,
    idempotencyKey: undefined,
    events: [event],
  });

// Every PaymentStore implementation must pass this suite.
export const describePaymentStoreContract = (
  name: string,
  deps: PaymentStoreContractDeps,
): void => {
  const createStore = (clock: () => Date = () => START) =>
    deps.createStore({ clock, indexOf });

  describeEventLogContract(name, {
    createLog: () =>
      deps.createStore({ clock: () => START, indexOf: () => undefined }),
    newStreamId: deps.newId,
  });

  describe(`${name} payment store contract`, () => {
    test('finds the payments of an order in the order they were initiated', async () => {
      const store = createStore();
      const [orderId, later, earlier] = [
        deps.newId(),
        deps.newId(),
        deps.newId(),
      ];
      await open(store, later, {
        type: 'opened',
        orderId,
        initiatedAt: '2026-01-02T00:00:00.000Z',
      });
      await open(store, earlier, {
        type: 'opened',
        orderId,
        initiatedAt: '2026-01-01T00:00:00.000Z',
      });

      expect(await store.findPaymentsOfOrder(orderId)).toEqual([
        earlier,
        later,
      ]);
      expect(await store.findPaymentsOfOrder(deps.newId())).toEqual([]);
    });

    test('finds the payment of a transfer reference', async () => {
      const store = createStore();
      const [paymentId, transferReference] = [deps.newId(), deps.newId()];
      await open(store, paymentId, {
        type: 'opened',
        orderId: deps.newId(),
        initiatedAt: START.toISOString(),
        transferReference,
      });

      expect(await store.findPaymentOfTransfer(transferReference)).toBe(
        paymentId,
      );
      expect(await store.findPaymentOfTransfer(deps.newId())).toBeUndefined();
    });

    test('refuses a second payment with the same transfer reference', async () => {
      const store = createStore();
      const [first, second, transferReference] = [
        deps.newId(),
        deps.newId(),
        deps.newId(),
      ];
      const opened: OpenedEvent = {
        type: 'opened',
        orderId: deps.newId(),
        initiatedAt: START.toISOString(),
        transferReference,
      };
      await open(store, first, opened);

      expect(await open(store, second, opened)).toEqual({
        outcome: 'conflict',
      });
      expect((await store.read(second)).version).toBe(0);
      expect(await store.findPaymentOfTransfer(transferReference)).toBe(first);
    });

    test('lets exactly one of two concurrent claims of an idempotency key win', async () => {
      const store = createStore();
      const key = deps.newId();

      const claims = await Promise.all(
        ['payment-a', 'payment-b'].map((paymentId) =>
          store.claimIdempotencyKey(key, { paymentId, requestHash: paymentId }),
        ),
      );

      expect(claims.map(({ outcome }) => outcome).sort()).toEqual([
        'claimed',
        'held',
      ]);
      const held = claims.find((claim) => claim.outcome === 'held');
      const winner =
        held?.outcome === 'held' ? held.record.paymentId : undefined;
      expect(['payment-a', 'payment-b']).toContain(winner ?? '');
    });

    test('returns the held record for a repeated idempotency key', async () => {
      const store = createStore();
      const key = deps.newId();
      await store.claimIdempotencyKey(key, {
        paymentId: 'payment-1',
        requestHash: 'hash-1',
      });

      expect(
        await store.claimIdempotencyKey(key, {
          paymentId: 'payment-2',
          requestHash: 'hash-2',
        }),
      ).toEqual({
        outcome: 'held',
        record: { paymentId: 'payment-1', requestHash: 'hash-1' },
      });
    });

    test('frees an idempotency key once its record expires', async () => {
      const clock = { now: START };
      const store = createStore(() => clock.now);
      const key = deps.newId();
      await store.claimIdempotencyKey(key, {
        paymentId: 'payment-1',
        requestHash: 'hash-1',
      });
      clock.now = new Date(START.getTime() + DAY_MS + 1000);

      expect(
        await store.claimIdempotencyKey(key, {
          paymentId: 'payment-2',
          requestHash: 'hash-2',
        }),
      ).toEqual({ outcome: 'claimed' });
    });
  });
};
