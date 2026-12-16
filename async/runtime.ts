import {
  type AcquirerClient,
  createAcquirerClient,
  createSecretReader,
} from '@payments/acquirer';
import { ValidationError } from '@payments/errors';
import { connectPayments, type Payments } from '@payments/gate';
import { parsePaymentEvent } from '@payments/schema';
import type { LambdaHandler } from '@payments/telemetry';
import type { z } from 'zod';

export const requireEnvironment = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Environment variable ${name} is not set`);
  }

  return value;
};

export const parseInput = <Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.infer<Schema> => {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues);

  return parsed.data;
};

export const connectPaymentsFromEnvironment = (): Payments =>
  connectPayments({
    tableName: requireEnvironment('PAYMENTS_TABLE_NAME'),
    parseEvent: parsePaymentEvent,
  });

export const connectAcquirerFromEnvironment = (): AcquirerClient =>
  createAcquirerClient({
    baseUrl: requireEnvironment('ACQUIRER_BASE_URL'),
    apiKey: createSecretReader({
      secretId: requireEnvironment('ACQUIRER_API_KEY_SECRET_ID'),
      clock: () => new Date(),
    }),
  });

// Builds the handler on the first invocation, so a test can import makeHandler without the deployed configuration.
export const onFirstInvocation = <Event, Result>(
  build: () => LambdaHandler<Event, Result>,
): LambdaHandler<Event, Result> => {
  const built: { handler?: LambdaHandler<Event, Result> } = {};

  return (event, context) => {
    built.handler ??= build();
    return built.handler(event, context);
  };
};
