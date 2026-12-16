import {
  assert,
  type ConfirmAuthorisation,
  type ConfirmFundsReceived,
  type ConfirmRefund,
  type ConfirmSettlement,
  type DeclineAuthorisation,
  decide,
  evolve,
  type FailRefund,
  type InitiatePayment,
  type PaymentCommand,
  type PaymentEvent,
  type PaymentRejection,
  type PaymentState,
  unreachable,
} from '@payments/core';
import {
  ConflictError,
  DecisionRejectedError,
  NotFoundError,
} from '@payments/errors';
import {
  createEventSourcedGate,
  type EventSourcedResult,
} from './event-sourcing.ts';
import { effectsOf, type PaymentEffects } from './payment-effects.ts';
import {
  claimPaymentId,
  contextOf,
  type InitiatePaymentRequest,
  type InitiationDeps,
} from './payment-initiation.ts';

export type LaterPaymentCommand = Exclude<PaymentCommand, InitiatePayment>;

// A bank transfer notification names the transfer reference, which the binding resolves to the payment.
export type FundsReceivedByReference = Omit<
  ConfirmFundsReceived,
  'paymentId'
> & { readonly transferReference: string };

export type AcquirerNotification = {
  readonly notificationId: string;
  readonly command:
    | ConfirmAuthorisation
    | DeclineAuthorisation
    | FundsReceivedByReference
    | ConfirmSettlement
    | ConfirmRefund
    | FailRefund;
};

// The events are those the command appended, or on a repeat those the first command with the key appended.
export type PaymentOutcome = {
  readonly state: PaymentState;
  readonly events: readonly PaymentEvent[];
};

export type PaymentsDeps = InitiationDeps;

export type Payments = {
  readonly initiate: (
    request: InitiatePaymentRequest,
    idempotencyKey: string,
  ) => Promise<PaymentOutcome>;
  readonly execute: (
    command: LaterPaymentCommand,
    idempotencyKey: string,
  ) => Promise<PaymentOutcome>;
  readonly recordNotification: (
    notification: AcquirerNotification,
  ) => Promise<PaymentOutcome>;
  readonly read: (paymentId: string) => Promise<PaymentState>;
  readonly listForOrder: (orderId: string) => Promise<readonly PaymentState[]>;
  readonly readEffects: (
    paymentId: string,
    sequence: number,
  ) => Promise<PaymentEffects>;
};

type PaymentResult = EventSourcedResult<
  PaymentState | undefined,
  PaymentEvent,
  PaymentRejection
>;

const outcomeOf = (
  result: PaymentResult,
  paymentId: string,
): PaymentOutcome => {
  switch (result.outcome) {
    case 'approved':
    case 'replayed':
      assert(
        result.state !== undefined,
        'Gate returned no state for a persisted decision',
      );
      return { state: result.state, events: result.events };
    case 'rejected':
      throw new DecisionRejectedError(
        result.rejection.code,
        result.rejection.reason,
      );
    case 'conflict':
      throw new ConflictError(
        `Payment ${paymentId} changed during the request. Retry it.`,
      );
    default:
      return unreachable(result, 'Unhandled gate outcome');
  }
};

export const createPayments = (deps: PaymentsDeps): Payments => {
  const gate = createEventSourcedGate({
    eventLog: deps.store,
    initialState: undefined,
    decide,
    evolve,
  });

  const read = async (paymentId: string): Promise<PaymentState> => {
    const state = await gate.load(paymentId);
    if (state === undefined) {
      throw new NotFoundError(`Payment ${paymentId} does not exist`);
    }

    return state;
  };

  const execute = async (
    command: LaterPaymentCommand,
    idempotencyKey: string,
  ): Promise<PaymentOutcome> =>
    outcomeOf(
      await gate.apply({
        streamId: command.paymentId,
        command,
        idempotencyKey,
      }),
      command.paymentId,
    );

  const initiate = async (
    request: InitiatePaymentRequest,
    idempotencyKey: string,
  ): Promise<PaymentOutcome> => {
    const paymentId = await claimPaymentId(deps, request, idempotencyKey);
    const command: InitiatePayment = {
      type: 'initiate_payment',
      context: contextOf(deps, request, paymentId),
    };

    return outcomeOf(
      await gate.apply({ streamId: paymentId, command, idempotencyKey }),
      paymentId,
    );
  };

  const recordNotification = async ({
    notificationId,
    command,
  }: AcquirerNotification): Promise<PaymentOutcome> => {
    if (command.type !== 'confirm_funds_received') {
      return execute(command, notificationId);
    }
    const { transferReference, ...funds } = command;
    const paymentId = await deps.store.findPaymentOfTransfer(transferReference);
    if (paymentId === undefined) {
      throw new NotFoundError(
        'Funds received failed: no payment has the transfer reference',
      );
    }

    return execute({ ...funds, paymentId }, notificationId);
  };

  // An order holds a payment for each attempt, so the list stays short enough to load each one.
  const listForOrder = async (
    orderId: string,
  ): Promise<readonly PaymentState[]> => {
    const paymentIds = await deps.store.findPaymentsOfOrder(orderId);

    return Promise.all(paymentIds.map(read));
  };

  const readEffects = async (
    paymentId: string,
    sequence: number,
  ): Promise<PaymentEffects> => {
    const loaded = await gate.loadEvent(paymentId, sequence);
    assert(
      loaded?.state !== undefined,
      'Payment stream is missing an event the table streamed',
    );

    return effectsOf(loaded.event, loaded.state, sequence);
  };

  return {
    initiate,
    execute,
    recordNotification,
    read,
    listForOrder,
    readEffects,
  };
};
