import { z } from 'zod';

export const identifierSchema = z.string().trim().min(1).max(128);

// An integer in minor units, so the core never sees a fraction of a penny.
export const moneySchema = z.int().positive().max(Number.MAX_SAFE_INTEGER);

export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'Currency must be an ISO 4217 code');

// Rewritten in UTC with milliseconds, because the core compares two instants as strings.
export const instantSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

// An acquirer code that explains a failure. No decision depends on it.
export const reasonSchema = z.string().trim().min(1).max(256);

export const idempotencyKeySchema = z.string().trim().min(1).max(255);

type BodyText = z.ZodPipe<
  z.ZodOptional<z.ZodNullable<z.ZodString>>,
  z.ZodTransform<unknown, string | null | undefined>
>;

// A request body arrives as text. An empty body parses as an empty object.
export const jsonBodySchema = <Body extends z.ZodType>(
  body: Body,
): z.ZodPipe<BodyText, Body> =>
  z
    .string()
    .nullish()
    .transform((text, context): unknown => {
      if (text === null || text === undefined || text.trim() === '') return {};
      try {
        return JSON.parse(text);
      } catch {
        context.addIssue({ code: 'custom', message: 'Body is not JSON' });
        return z.NEVER;
      }
    })
    .pipe(body);
