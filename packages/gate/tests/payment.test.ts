import { describe, expect, test } from 'bun:test';
import type { PaymentEvent } from '@payments/core';
import {
  ConflictError,
  DecisionRejectedError,
  NotFoundError,
} from '@payments/errors';
import { createInMemoryPaymentStore, type PaymentStore } from '@payments/store';
import {
  createPayments,
  type InitiatePaymentRequest,
  paymentIndexOf,
} from '../index.ts';

const NOW = new Date('2026-03-01T10:00:00.000Z');
const card: InitiatePaymentRequest = {
  method: 'card',
  orderId: 'order-1',
  amount: 5_000,
  currency: 'GBP',
  cardToken: 'card-token-1',
};
const bankTransfer: InitiatePaymentRequest = {
  method: 'bank_transfer',
  orderId: 'order-1',
  amount: 5_000,
  currency: 'GBP',
};

const setUp = (store?: PaymentStore<PaymentEvent>) => {
  const ids = { payment: 0, reference: 0 };
  const paymentStore =
    store ??
    createInMemoryPaymentStore<PaymentEvent>({
      clock: () => NOW,
      indexOf: paymentIndexOf,
    });
  const payments = createPayments({
    store: paymentStore,
    clock: () => NOW,
    generatePaymentId: () => `payment-${++ids.payment}`,
    generateTransferReference: () => `REF${++ids.reference}`,
  });

  return { payments, store: paymentStore };
};

const occurredAt = '2026-03-01T11:00:00.000Z';

describe('payments binding', () => {
  test('initiates a card payment that expires after 7 days', async () => {
    const { payments } = setUp();

    const { state } = await payments.initiate(card, 'key-1');

    expect(state.status).toBe('authorising');
    expect(state.context).toEqual({
      ...card,
      paymentId: 'payment-1',
      initiatedAt: '2026-03-01T10:00:00.000Z',
      expiresAt: '2026-03-08T10:00:00.000Z',
    });
  });

  test('initiates a bank transfer with a reference that expires after 14 days', async () => {
    const { payments, store } = setUp();

    const { state } = await payments.initiate(bankTransfer, 'key-1');

    expect(state.status).toBe('awaiting_funds');
    expect(state.context).toMatchObject({
      transferReference: 'REF1',
      expiresAt: '2026-03-15T10:00:00.000Z',
    });
    expect(await store.findPaymentOfTransfer('REF1')).toBe('payment-1');
  });

  test('returns the existing payment for a repeated initiation', async () => {
    const { payments, store } = setUp();
    await payments.initiate(card, 'key-1');

    const { state } = await payments.initiate(card, 'key-1');

    expect(state.context.paymentId).toBe('payment-1');
    expect(await store.findPaymentsOfOrder('order-1')).toEqual(['payment-1']);
  });

  test('refuses an idempotency key reused for another request', async () => {
    const { payments } = setUp();
    await payments.initiate(card, 'key-1');

    const repeat = payments.initiate({ ...card, amount: 6_000 }, 'key-1');

    await expect(repeat).rejects.toBeInstanceOf(ConflictError);
  });

  test('initiates the claimed payment id when a retry follows a failed append', async () => {
    const store = createInMemoryPaymentStore<PaymentEvent>({
      clock: () => NOW,
      indexOf: paymentIndexOf,
    });
    const failing = {
      ...store,
      append: () => Promise.reject(new Error('Network')),
    };
    await expect(
      setUp(failing).payments.initiate(card, 'key-1'),
    ).rejects.toThrow('Network');

    const { state } = await setUp(store).payments.initiate(card, 'key-1');

    expect(state.context.paymentId).toBe('payment-1');
  });

  test('raises a rejection of the core as a DecisionRejectedError', async () => {
    const { payments } = setUp();
    await payments.initiate(card, 'key-1');

    const capture = payments.execute(
      {
        type: 'request_capture',
        paymentId: 'payment-1',
        occurredAt,
        amount: 5_000,
      },
      'key-2',
    );

    await expect(capture).rejects.toMatchObject({
      constructor: DecisionRejectedError,
      code: 'transition-not-allowed',
    });
  });

  test('raises a lost race as a ConflictError', async () => {
    const { store } = setUp();
    await setUp(store).payments.initiate(card, 'key-1');
    const racing = {
      ...store,
      append: async () => ({ outcome: 'conflict' as const }),
    };

    const cancel = setUp(racing).payments.execute(
      {
        type: 'confirm_authorisation',
        paymentId: 'payment-1',
        occurredAt,
        authorisedAmount: 5_000,
        acquirerReference: 'acq-1',
      },
      'key-2',
    );

    await expect(cancel).rejects.toBeInstanceOf(ConflictError);
  });

  test('reads a payment and refuses one that does not exist', async () => {
    const { payments } = setUp();
    await payments.initiate(card, 'key-1');

    expect((await payments.read('payment-1')).status).toBe('authorising');
    await expect(payments.read('payment-9')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  test('lists the payments of an order', async () => {
    const { payments } = setUp();
    await payments.initiate(card, 'key-1');
    await payments.initiate(bankTransfer, 'key-2');

    const listed = await payments.listForOrder('order-1');

    expect(listed.map(({ context }) => context.paymentId)).toEqual([
      'payment-1',
      'payment-2',
    ]);
  });

  test('resolves a funds-received notification by its transfer reference', async () => {
    const { payments } = setUp();
    await payments.initiate(bankTransfer, 'key-1');

    const { state } = await payments.recordNotification({
      notificationId: 'notification-1',
      command: {
        type: 'confirm_funds_received',
        transferReference: 'REF1',
        occurredAt,
        amount: 5_000,
      },
    });

    expect(state.status).toBe('captured');
  });

  test('refuses funds received for an unknown transfer reference', async () => {
    const { payments } = setUp();

    const notification = payments.recordNotification({
      notificationId: 'notification-1',
      command: {
        type: 'confirm_funds_received',
        transferReference: 'REF9',
        occurredAt,
        amount: 5_000,
      },
    });

    await expect(notification).rejects.toBeInstanceOf(NotFoundError);
  });

  test('records a repeated notification once', async () => {
    const { payments, store } = setUp();
    await payments.initiate(card, 'key-1');
    const notification = {
      notificationId: 'notification-1',
      command: {
        type: 'confirm_authorisation' as const,
        paymentId: 'payment-1',
        occurredAt,
        authorisedAmount: 5_000,
        acquirerReference: 'acq-1',
      },
    };
    await payments.recordNotification(notification);

    const { state } = await payments.recordNotification(notification);

    expect(state.status).toBe('authorised');
    expect((await store.read('payment-1')).version).toBe(2);
  });

  test('reads the effects of a streamed event', async () => {
    const { payments } = setUp();
    await payments.initiate(card, 'key-1');

    const effects = await payments.readEffects('payment-1', 1);

    expect(effects.durableEffects.map(({ name }) => name)).toEqual([
      'authorise-payment',
      'expire-payment',
    ]);
  });
});
