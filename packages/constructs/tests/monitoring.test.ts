import { describe, expect, test } from 'bun:test';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Metric } from 'aws-cdk-lib/aws-cloudwatch';
import { Api, ASSERTION_NAMESPACE, Monitoring } from '../index.ts';
import { createTestFunction, createTestStack } from './fixtures/stack.ts';

const synthesiseMonitoring = (): Template => {
  const stack = createTestStack();
  const handler = createTestFunction(stack, 'test-handler');
  const api = new Api(stack, 'TestApi', {
    restApiName: 'test-api',
    description: 'Answers the construct tests',
    routes: [{ method: 'POST', path: '/hooks', handler, public: true }],
  });
  new Monitoring(stack, 'Monitoring', {
    name: 'test',
    api: api.restApi,
    functions: [handler],
    failureMetrics: [
      {
        alarmName: 'test-execution-failed',
        description: 'A durable execution failed',
        metric: new Metric({
          namespace: 'AWS/Lambda',
          metricName: 'DurableExecutionFailed',
        }),
      },
    ],
  });
  return Template.fromStack(stack);
};

const template = synthesiseMonitoring();

const alarmIdOf = (alarmName: string): string => {
  const [id] = Object.keys(
    template.findResources('AWS::CloudWatch::Alarm', {
      Properties: { AlarmName: alarmName },
    }),
  );
  if (id === undefined) throw new Error(`No alarm is named ${alarmName}`);
  return id;
};

describe('Monitoring', () => {
  test('counts the wide events of each function with a failed assertion', () => {
    template.hasResourceProperties('AWS::Logs::MetricFilter', {
      FilterPattern: '{ $.outcome = "assertion_failed" }',
      LogGroupName: {
        Ref: Match.stringLikeRegexp('^testhandlerFunctionLogGroup'),
      },
      MetricTransformations: [
        {
          MetricNamespace: ASSERTION_NAMESPACE,
          MetricName: 'test-handler',
          MetricValue: '1',
        },
      ],
    });
  });

  test('fires an alarm on a single failed assertion', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'test-handler-assertion-failed',
      Namespace: ASSERTION_NAMESPACE,
      MetricName: 'test-handler',
      Statistic: 'Sum',
      Threshold: 1,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      TreatMissingData: 'notBreaching',
    });
  });

  test('alarms on function errors, API server errors and each failure metric', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'test-handler-errors',
      MetricName: 'Errors',
      Threshold: 1,
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'test-api-server-errors',
      MetricName: '5XXError',
      Threshold: 1,
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'test-execution-failed',
      MetricName: 'DurableExecutionFailed',
      Threshold: 1,
    });
  });

  test('notifies the topic on ALARM and OK when any alarm fires', () => {
    const [topicId] = Object.keys(
      template.findResources('AWS::SNS::Topic', {
        Properties: { TopicName: 'test-alarms', TracingConfig: 'Active' },
      }),
    );
    const [composite] = Object.values(
      template.findResources('AWS::CloudWatch::CompositeAlarm'),
    );
    const rule = JSON.stringify(composite?.Properties.AlarmRule);

    expect(topicId).toBeDefined();
    expect(composite?.Properties).toMatchObject({
      AlarmName: 'test-any-failure',
      AlarmActions: [{ Ref: topicId }],
      OKActions: [{ Ref: topicId }],
    });
    for (const alarmName of [
      'test-handler-assertion-failed',
      'test-handler-errors',
      'test-api-server-errors',
      'test-execution-failed',
    ]) {
      expect(rule).toContain(alarmIdOf(alarmName));
    }
  });
});
