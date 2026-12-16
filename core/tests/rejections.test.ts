import { describe, expect, test } from 'bun:test';
import { AssertionError, decide, type PaymentCommand } from '../index.ts';
import { commands, states } from './payments.ts';

const laterCommands: readonly PaymentCommand[] = Object.values(commands).filter(
  (command) => command.type !== 'initiate_payment',
);

describe('a command before initiation', () => {
  test.each(laterCommands)('rejects $type on an empty stream', (command) => {
    expect(decide(undefined, command)).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'transition-not-allowed',
        reason: `${command.type} failed: the payment does not exist`,
      },
    });
  });
});

describe('a terminal payment', () => {
  const terminal = [
    ['declined', states.declined],
    ['cancelled', states.cancelled],
    ['expired', states.expired],
  ] as const;

  test.each(
    terminal.flatMap(([status, state]) =>
      laterCommands.map((command) => [status, state, command] as const),
    ),
  )('%s rejects every command', (status, state, command) => {
    expect(decide(state(), command)).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'terminal-is-final',
        reason: `${command.type} failed: the payment is ${status}`,
      },
    });
  });
});

describe('a command outside the transition table', () => {
  test.each([
    ['authorising', states.authorising, commands.requestCapture],
    ['authorised', states.authorised, commands.confirmCapture],
    ['capturing', states.capturing, commands.cancelPayment],
    ['captured', states.captured, commands.expirePayment],
    ['settled', states.settled, commands.confirmSettlement],
    ['awaiting_funds', states.awaitingFunds, commands.confirmAuthorisation],
  ] as const)('%s rejects %o', (status, state, command) => {
    expect(decide(state(), command)).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'transition-not-allowed',
        reason: `${command.type} failed: the payment is ${status}`,
      },
    });
  });

  test.each([
    commands.requestRefund,
    commands.confirmRefund,
    commands.failRefund,
  ])('rejects $type before capture', (command) => {
    expect(decide(states.authorised(), command)).toEqual({
      outcome: 'rejected',
      rejection: {
        code: 'refund-requires-capture',
        reason: `${command.type} failed: the payment is authorised`,
      },
    });
  });
});

describe('a command the shell should never send', () => {
  test('asserts on a command for another payment', () => {
    expect(() =>
      decide(states.authorised(), {
        ...commands.cancelPayment,
        paymentId: 'payment-2',
      }),
    ).toThrow(
      new AssertionError('Command reached the stream of another payment'),
    );
  });

  test.each([
    [
      states.authorising,
      { ...commands.confirmAuthorisation, authorisedAmount: 0 },
    ],
    [states.authorised, { ...commands.requestCapture, amount: 0 }],
    [states.capturing, { ...commands.confirmCapture, amount: -1 }],
    [states.awaitingFunds, { ...commands.confirmFundsReceived, amount: 0.5 }],
    [states.captured, { ...commands.requestRefund, amount: 0 }],
  ] as const)('asserts on a non-positive amount in %#', (state, command) => {
    expect(() => decide(state(), command)).toThrow(
      new AssertionError('Command amount is not a positive integer'),
    );
  });

  test('asserts on a fractional capture amount', () => {
    expect(() =>
      decide(states.authorised(), { ...commands.requestCapture, amount: 1.5 }),
    ).toThrow(AssertionError);
  });
});
