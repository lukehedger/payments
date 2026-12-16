import {
  type CardPaymentContext,
  type PaymentEvent,
  type PaymentMethod,
  type PaymentState,
  refundedAmount,
  unreachable,
} from '@payments/core';

type Facts = Pick<CardPaymentContext, 'paymentId' | 'amount' | 'currency'>;

// The durable function that follows an event, with the facts its acquirer call needs (DOMAIN.md section 6).
export type DurableEffect =
  | {
      readonly name: 'authorise-payment';
      readonly input: Facts & Pick<CardPaymentContext, 'cardToken'>;
    }
  | { readonly name: 'capture-payment'; readonly input: Facts }
  | {
      readonly name: 'void-authorisation';
      readonly input: Pick<Facts, 'paymentId'>;
    }
  | {
      readonly name: 'refund-payment';
      readonly input: Facts & { readonly refundId: string };
    }
  | {
      readonly name: 'expire-payment';
      readonly input: Pick<CardPaymentContext, 'paymentId' | 'expiresAt'>;
    };

export type DurableEffectName = DurableEffect['name'];

type LaterEvent = Exclude<PaymentEvent, { readonly type: 'payment_initiated' }>;

// DOMAIN.md section 7 names the published event that follows each event.
const PUBLISHED = {
  authorisation_confirmed: 'payment.authorised',
  authorisation_declined: 'payment.declined',
  capture_requested: undefined,
  capture_confirmed: 'payment.captured',
  capture_failed: undefined,
  funds_received: 'payment.captured',
  settlement_confirmed: 'payment.settled',
  payment_cancelled: 'payment.cancelled',
  payment_expired: 'payment.expired',
  refund_requested: undefined,
  refund_confirmed: 'refund.confirmed',
  refund_failed: 'refund.failed',
} as const satisfies Record<LaterEvent['type'], string | undefined>;

export type PublishedDetailType = NonNullable<
  (typeof PUBLISHED)[LaterEvent['type']]
>;

export type PublishedEvent = {
  readonly detailType: PublishedDetailType;
  readonly detail: {
    readonly schemaVersion: 1;
    readonly eventId: string;
    readonly occurredAt: string;
    readonly paymentId: string;
    readonly orderId: string;
    readonly method: PaymentMethod;
    readonly currency: string;
    readonly amount: number;
    readonly authorisedAmount: number;
    readonly capturedAmount: number;
    readonly refundedAmount: number;
    readonly refundId?: string;
  };
};

export type PaymentEffects = {
  readonly durableEffects: readonly DurableEffect[];
  readonly published: PublishedEvent | undefined;
};

export const effectsOf = (
  event: PaymentEvent,
  state: PaymentState,
  sequence: number,
): PaymentEffects => ({
  durableEffects: durableEffectsOf(event, state),
  published: publishedOf(event, state, sequence),
});

const durableEffectsOf = (
  event: PaymentEvent,
  state: PaymentState,
): readonly DurableEffect[] => {
  const { context } = state;
  const { paymentId, amount, currency } = context;
  const expiry: DurableEffect = {
    name: 'expire-payment',
    input: { paymentId, expiresAt: context.expiresAt },
  };

  switch (event.type) {
    case 'payment_initiated':
      if (context.method === 'bank_transfer') return [expiry];
      return [
        {
          name: 'authorise-payment',
          input: { paymentId, amount, currency, cardToken: context.cardToken },
        },
        expiry,
      ];
    case 'capture_requested':
      return [
        {
          name: 'capture-payment',
          input: { paymentId, amount: event.amount, currency },
        },
      ];
    // Only an authorised card holds funds to release. A bank transfer is cancelled before any money moves.
    case 'payment_cancelled':
      if (context.method === 'bank_transfer') return [];
      return [{ name: 'void-authorisation', input: { paymentId } }];
    case 'refund_requested':
      return [
        {
          name: 'refund-payment',
          input: {
            paymentId,
            refundId: event.refundId,
            amount: event.amount,
            currency,
          },
        },
      ];
    case 'authorisation_confirmed':
    case 'authorisation_declined':
    case 'capture_confirmed':
    case 'capture_failed':
    case 'funds_received':
    case 'settlement_confirmed':
    case 'payment_expired':
    case 'refund_confirmed':
    case 'refund_failed':
      return [];
    default:
      return unreachable(event, 'Unhandled payment event');
  }
};

const publishedOf = (
  event: PaymentEvent,
  state: PaymentState,
  sequence: number,
): PublishedEvent | undefined => {
  if (event.type === 'payment_initiated') return undefined;
  const detailType = PUBLISHED[event.type];
  if (detailType === undefined) return undefined;
  const { context } = state;

  return {
    detailType,
    detail: {
      schemaVersion: 1,
      eventId: `${context.paymentId}:${sequence}`,
      occurredAt: event.occurredAt,
      paymentId: context.paymentId,
      orderId: context.orderId,
      method: context.method,
      currency: context.currency,
      amount: context.amount,
      authorisedAmount: state.authorisedAmount,
      capturedAmount: state.capturedAmount,
      refundedAmount: refundedAmount(state),
      ...('refundId' in event && { refundId: event.refundId }),
    },
  };
};
