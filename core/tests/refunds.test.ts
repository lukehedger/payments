import { describe, expect, test } from 'bun:test';
import {
  decide,
  pendingRefundAmount,
  refundedAmount,
  type PaymentCommand,
  type PaymentState,
} from '../index.ts';
import { AMOUNT, BEFORE_EXPIRY, apply, commands, states } from './payments.ts';

const after = (
  state: PaymentState,
  ...history: readonly PaymentCommand[]
): PaymentState =>
  history.reduce((current, command) => {
    const next = apply(current, decide(current, command));
    if (next === undefined) throw new Error('History produced no state');
    return next;
  }, state);

const refund = (refundId: string, amount: number): PaymentCommand => ({
  ...commands.requestRefund,
  refundId,
  amount,
});

describe('request_refund', () => {
  test.each([
    ['captured', states.captured],
    ['settled', states.settled],
  ] as const)('adds a requested refund to a %s payment', (status, state) => {
    const decision = decide(state(), commands.requestRefund);
    const next = after(state(), commands.requestRefund);

    expect(decision).toEqual({
      outcome: 'approved',
      events: [
        {
          type: 'refund_requested',
          occurredAt: BEFORE_EXPIRY,
          refundId: 'refund-1',
          amount: 4_000,
        },
      ],
    });
    expect(next.status).toBe(status);
    expect(next.refunds).toEqual([
      {
        refundId: 'refund-1',
        amount: 4_000,
        status: 'requested',
        failureReason: undefined,
      },
    ]);
    expect(pendingRefundAmount(next)).toBe(4_000);
    expect(refundedAmount(next)).toBe(0);
  });

  test('accepts a refund of the whole captured amount', () => {
    const next = after(states.captured(), refund('refund-1', AMOUNT));

    expect(pendingRefundAmount(next)).toBe(AMOUNT);
  });

  test('rejects a refund above the captured amount', () => {
    expect(decide(states.captured(), refund('refund-1', AMOUNT + 1))).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'refunds-within-captured',
        reason: 'Refund failed: amount exceeds the refundable amount',
      },
    });
  });

  test('counts requested and confirmed refunds against the captured amount', () => {
    const state = after(
      states.captured(),
      refund('refund-1', 3_000),
      { ...commands.confirmRefund, refundId: 'refund-1' },
      refund('refund-2', 3_000),
    );

    expect(decide(state, refund('refund-3', 4_000)).outcome).toBe('approved');
    expect(decide(state, refund('refund-3', 4_001)).outcome).toBe('rejected');
  });

  test('releases the amount of a failed refund', () => {
    const state = after(
      states.captured(),
      refund('refund-1', AMOUNT),
      commands.failRefund,
    );

    expect(decide(state, refund('refund-2', AMOUNT)).outcome).toBe('approved');
  });
});

describe('confirm_refund', () => {
  test('confirms a requested refund and leaves the status unchanged', () => {
    const requested = after(states.settled(), commands.requestRefund);
    const decision = decide(requested, commands.confirmRefund);
    const next = after(requested, commands.confirmRefund);

    expect(decision).toEqual({
      outcome: 'approved',
      events: [
        {
          type: 'refund_confirmed',
          occurredAt: BEFORE_EXPIRY,
          refundId: 'refund-1',
        },
      ],
    });
    expect(next.status).toBe('settled');
    expect(next.refunds[0]?.status).toBe('confirmed');
    expect(refundedAmount(next)).toBe(4_000);
    expect(pendingRefundAmount(next)).toBe(0);
  });

  test('resolves only the refund it names', () => {
    const next = after(
      states.captured(),
      refund('refund-1', 1_000),
      refund('refund-2', 2_000),
      { ...commands.confirmRefund, refundId: 'refund-2' },
    );

    expect(next.refunds.map(({ status }) => status)).toEqual([
      'requested',
      'confirmed',
    ]);
  });

  test.each([
    [
      'an unknown refund',
      after(states.captured(), commands.requestRefund),
      'refund-2',
    ],
    [
      'a confirmed refund',
      after(states.captured(), commands.requestRefund, commands.confirmRefund),
      'refund-1',
    ],
  ])('rejects %s', (_case, state, refundId) => {
    expect(decide(state, { ...commands.confirmRefund, refundId })).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'refund-not-requested',
        reason: 'Refund confirmation failed: the refund is not requested',
      },
    });
  });
});

describe('fail_refund', () => {
  test('fails a requested refund with its reason', () => {
    const requested = after(states.captured(), commands.requestRefund);
    const decision = decide(requested, commands.failRefund);
    const next = after(requested, commands.failRefund);

    expect(decision).toEqual({
      outcome: 'approved',
      events: [
        {
          type: 'refund_failed',
          occurredAt: BEFORE_EXPIRY,
          refundId: 'refund-1',
          failureReason: 'card_closed',
        },
      ],
    });
    expect(next.status).toBe('captured');
    expect(next.refunds).toEqual([
      {
        refundId: 'refund-1',
        amount: 4_000,
        status: 'failed',
        failureReason: 'card_closed',
      },
    ]);
    expect(pendingRefundAmount(next)).toBe(0);
    expect(refundedAmount(next)).toBe(0);
  });

  test('fails a requested refund on a settled payment', () => {
    const next = after(
      states.settled(),
      commands.requestRefund,
      commands.failRefund,
    );

    expect(next.status).toBe('settled');
    expect(next.refunds[0]?.status).toBe('failed');
  });

  test('rejects a refund that is not requested', () => {
    const failed = after(
      states.captured(),
      commands.requestRefund,
      commands.failRefund,
    );

    expect(decide(failed, commands.failRefund)).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'refund-not-requested',
        reason:
          'Refund failure could not be recorded: the refund is not requested',
      },
    });
  });
});
