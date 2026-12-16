import { createHash } from 'node:crypto';
import type {
  BankTransferPaymentContext,
  CardPaymentContext,
  PaymentContext,
  PaymentEvent,
} from '@payments/core';
import { ConflictError } from '@payments/errors';
import type { PaymentIndex, PaymentStore } from '@payments/store';

// The shell generates the payment id, the transfer reference and both times.
type Generated = 'paymentId' | 'initiatedAt' | 'expiresAt';
export type InitiatePaymentRequest =
  | Omit<CardPaymentContext, Generated>
  | Omit<BankTransferPaymentContext, Generated | 'transferReference'>;

export type InitiationDeps = {
  readonly store: PaymentStore<PaymentEvent>;
  readonly clock: () => Date;
  readonly generatePaymentId: () => string;
  readonly generateTransferReference: () => string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// DOMAIN.md section 2.3 sets how long each method waits for capture.
const EXPIRY_DAYS: Readonly<Record<PaymentContext['method'], number>> = {
  card: 7,
  bank_transfer: 14,
};

// The schema fixes the key order of a parsed request, so equal requests hash the same.
const hashOf = (request: InitiatePaymentRequest): string =>
  createHash('sha256').update(JSON.stringify(request)).digest('hex');

// A repeat of the same request reuses the payment id it claimed, so a retry after a failed append initiates the same payment.
export const claimPaymentId = async (
  deps: InitiationDeps,
  request: InitiatePaymentRequest,
  idempotencyKey: string,
): Promise<string> => {
  const requestHash = hashOf(request);
  const proposed = deps.generatePaymentId();
  const claim = await deps.store.claimIdempotencyKey(idempotencyKey, {
    paymentId: proposed,
    requestHash,
  });
  if (claim.outcome === 'claimed') return proposed;
  if (claim.record.requestHash !== requestHash) {
    throw new ConflictError(
      'Initiation failed: the idempotency key belongs to another request',
    );
  }

  return claim.record.paymentId;
};

export const contextOf = (
  deps: InitiationDeps,
  request: InitiatePaymentRequest,
  paymentId: string,
): PaymentContext => {
  const now = deps.clock();
  const times = {
    initiatedAt: now.toISOString(),
    expiresAt: new Date(
      now.getTime() + EXPIRY_DAYS[request.method] * DAY_MS,
    ).toISOString(),
  };
  if (request.method === 'card') return { ...request, ...times, paymentId };

  return {
    ...request,
    ...times,
    paymentId,
    transferReference: deps.generateTransferReference(),
  };
};

// The store writes these entries with the first event, so the order and transfer lookups never miss a payment.
export const paymentIndexOf = (
  event: PaymentEvent,
): PaymentIndex | undefined => {
  if (event.type !== 'payment_initiated') return undefined;
  const { context } = event;

  return {
    orderId: context.orderId,
    initiatedAt: context.initiatedAt,
    transferReference:
      context.method === 'bank_transfer'
        ? context.transferReference
        : undefined,
  };
};
