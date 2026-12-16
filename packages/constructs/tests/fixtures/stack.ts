import { join } from 'node:path';
import { App, Duration, Stack } from 'aws-cdk-lib';
import { LambdaFunction, type LambdaFunctionProps } from '../../index.ts';

export const HANDLER_ENTRY = join(import.meta.dirname, 'handler.ts');

// Skipping the bundling keeps each synth fast, and no test reads the bundle.
export const createTestStack = (): Stack =>
  new Stack(new App({ context: { 'aws:cdk:bundling-stacks': [] } }), 'Test', {
    env: { account: '123456789012', region: 'eu-west-2' },
  });

export const createTestFunction = (
  stack: Stack,
  functionName: string,
  props: Partial<LambdaFunctionProps> = {},
): LambdaFunction =>
  new LambdaFunction(stack, `${functionName}Function`, {
    functionName,
    description: 'Answers the construct tests',
    entry: HANDLER_ENTRY,
    memorySize: 256,
    timeout: Duration.seconds(5),
    ...props,
  });
