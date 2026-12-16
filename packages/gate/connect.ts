import { randomInt, randomUUID } from 'node:crypto';
import type { PaymentEvent } from '@payments/core';
import { createDynamoPaymentStore } from '@payments/store';
import { paymentIndexOf } from './payment-initiation.ts';
import { createPayments, type Payments } from './payment.ts';

export type PaymentsConfig = {
  readonly tableName: string;
  readonly parseEvent: (value: unknown) => PaymentEvent;
};

// No 0, O, 1 or I, so a customer cannot misread the reference they quote.
const REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REFERENCE_LENGTH = 12;

const generateTransferReference = (): string =>
  Array.from(
    { length: REFERENCE_LENGTH },
    () => REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)],
  ).join('');

// The binding a deployed handler uses: the DynamoDB store, the system clock and random identifiers.
export const connectPayments = (config: PaymentsConfig): Payments => {
  const clock = (): Date => new Date();

  return createPayments({
    store: createDynamoPaymentStore({
      tableName: config.tableName,
      parseEvent: config.parseEvent,
      clock,
      indexOf: paymentIndexOf,
    }),
    clock,
    generatePaymentId: randomUUID,
    generateTransferReference,
  });
};
