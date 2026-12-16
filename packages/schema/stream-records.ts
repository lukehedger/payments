import { z } from 'zod';

const SEQUENCE_PATTERN = /^EVENT#(\d+)$/;
const PAYMENT_PATTERN = /^PAYMENT#(.+)$/;

const keysSchema = z.object({
  PK: z.object({ S: z.string() }),
  SK: z.object({ S: z.string() }),
});

// Every event item is inserted once and never changed, so only an insert of a PAYMENT# event item starts an effect.
export const paymentEventRecordSchema = z
  .object({
    eventName: z.string().optional(),
    dynamodb: z.object({ Keys: keysSchema }),
  })
  .transform(({ eventName, dynamodb }) => {
    if (eventName !== 'INSERT') return undefined;
    const paymentId = PAYMENT_PATTERN.exec(dynamodb.Keys.PK.S)?.[1];
    const sequence = SEQUENCE_PATTERN.exec(dynamodb.Keys.SK.S)?.[1];
    if (paymentId === undefined || sequence === undefined) return undefined;
    return { paymentId, sequence: Number(sequence) };
  });

export type PaymentEventRecord = NonNullable<
  z.infer<typeof paymentEventRecordSchema>
>;

export const paymentEventStreamSchema = z
  .object({ Records: z.array(paymentEventRecordSchema) })
  .transform(({ Records }) => Records.filter((record) => record !== undefined));
