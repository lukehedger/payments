import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { IntegrationError } from '@payments/errors';

export type DurableStart = {
  // A qualified function ARN, because a durable function runs a published version.
  readonly functionName: string;
  // Lambda returns the running execution for a repeated name and payload, so a retried start runs nothing twice.
  readonly executionName: string;
  readonly input: Readonly<Record<string, string | number>>;
};

export type StartDurableExecution = (start: DurableStart) => Promise<void>;

export type DurableStarterDeps = {
  readonly client?: Pick<LambdaClient, 'send'>;
};

export const createDurableStarter = (
  deps: DurableStarterDeps = {},
): StartDurableExecution => {
  const client = deps.client ?? new LambdaClient({});

  return async ({ functionName, executionName, input }) => {
    const { StatusCode, FunctionError } = await client.send(
      new InvokeCommand({
        FunctionName: functionName,
        InvocationType: 'Event',
        DurableExecutionName: executionName,
        Payload: new TextEncoder().encode(JSON.stringify(input)),
      }),
    );
    if (FunctionError !== undefined || StatusCode !== 202) {
      throw new IntegrationError('lambda', {
        cause: new Error(`Starting ${executionName} answered ${StatusCode}`),
      });
    }
  };
};
