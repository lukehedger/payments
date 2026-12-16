import { describe, expect, test } from 'bun:test';
import { Duration } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { createTestFunction, createTestStack } from './fixtures/stack.ts';

describe('LambdaFunction', () => {
  test('runs on ARM64 and Node.js 26 with active tracing', () => {
    const stack = createTestStack();
    createTestFunction(stack, 'test-function', {
      environment: { TABLE_NAME: 'payments' },
    });

    Template.fromStack(stack).hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'test-function',
      Description: 'Answers the construct tests',
      Architectures: ['arm64'],
      Runtime: 'nodejs26.x',
      Handler: 'index.handler',
      MemorySize: 256,
      Timeout: 5,
      TracingConfig: { Mode: 'Active' },
      LoggingConfig: Match.objectLike({ LogFormat: 'JSON' }),
      Environment: { Variables: { TABLE_NAME: 'payments' } },
    });
  });

  test('writes to its own log group, kept for 30 days', () => {
    const stack = createTestStack();
    createTestFunction(stack, 'test-function');
    const template = Template.fromStack(stack);
    const [logGroupId] = Object.keys(
      template.findResources('AWS::Logs::LogGroup', {
        Properties: {
          LogGroupName: '/aws/lambda/test-function',
          RetentionInDays: 30,
        },
      }),
    );

    expect(logGroupId).toBeDefined();
    template.hasResourceProperties('AWS::Lambda::Function', {
      LoggingConfig: { LogFormat: 'JSON', LogGroup: { Ref: logGroupId } },
    });
  });

  test('becomes durable with a durable configuration', () => {
    const stack = createTestStack();
    createTestFunction(stack, 'test-function', {
      durableConfig: { executionTimeout: Duration.days(15) },
    });

    Template.fromStack(stack).hasResourceProperties('AWS::Lambda::Function', {
      DurableConfig: Match.objectLike({ ExecutionTimeout: 15 * 24 * 60 * 60 }),
    });
  });

  test('stays an ordinary function without one', () => {
    const stack = createTestStack();
    createTestFunction(stack, 'test-function');

    Template.fromStack(stack).hasResourceProperties('AWS::Lambda::Function', {
      DurableConfig: Match.absent(),
    });
  });

  test('keeps its fixed name for alarms and metrics', () => {
    const stack = createTestStack();

    expect(createTestFunction(stack, 'test-function').name).toBe(
      'test-function',
    );
  });
});
