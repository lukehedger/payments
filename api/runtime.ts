import { connectPayments, type Payments } from '@payments/gate';
import { parsePaymentEvent } from '@payments/schema';
import type { LambdaHandler } from '@payments/telemetry';

export const requireEnvironment = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Environment variable ${name} is not set`);
  }

  return value;
};

export const connectPaymentsFromEnvironment = (): Payments =>
  connectPayments({
    tableName: requireEnvironment('PAYMENTS_TABLE_NAME'),
    parseEvent: parsePaymentEvent,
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
