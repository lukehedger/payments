import { Duration } from 'aws-cdk-lib';
import type { RestApi } from 'aws-cdk-lib/aws-apigateway';
import {
  Alarm,
  AlarmRule,
  ComparisonOperator,
  CompositeAlarm,
  type IMetric,
  TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { FilterPattern, MetricFilter } from 'aws-cdk-lib/aws-logs';
import { Topic, TracingConfig } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import type { LambdaFunction } from './lambda-function.ts';

// A failure that no Lambda error shows, such as a durable execution that records FAILED.
export type FailureMetric = {
  readonly alarmName: string;
  readonly description: string;
  readonly metric: IMetric;
};

export type MonitoringProps = {
  // Prefixes the topic and the composite alarm.
  readonly name: string;
  readonly api: RestApi;
  readonly functions: readonly LambdaFunction[];
  readonly failureMetrics: readonly FailureMetric[];
};

// The namespace of the metric that counts each function's failed assertions.
export const ASSERTION_NAMESPACE = 'Payments/AssertionFailures';

const PERIOD = Duration.minutes(1);

export class Monitoring extends Construct {
  public readonly topic: Topic;
  public readonly alarms: readonly Alarm[];

  public constructor(scope: Construct, id: string, props: MonitoringProps) {
    super(scope, id);
    this.topic = new Topic(this, 'AlarmTopic', {
      topicName: `${props.name}-alarms`,
      displayName: `Alarms that need someone to act on ${props.name}`,
      tracingConfig: TracingConfig.ACTIVE,
    });

    this.alarms = [
      this.alarmOnApiServerErrors(props),
      ...props.functions.flatMap((fn) => [
        this.alarmOnFunctionErrors(fn),
        this.alarmOnFailedAssertions(fn),
      ]),
      ...props.failureMetrics.map((failure) => this.alarmOnFailure(failure)),
    ];
    this.notifyOnAnyAlarm(props.name);
  }

  private alarmOnApiServerErrors(props: MonitoringProps): Alarm {
    return this.alarmOnFailure({
      alarmName: `${props.api.restApiName}-server-errors`,
      description: `${props.api.restApiName} answered a 5XX response`,
      metric: props.api.metricServerError({ period: PERIOD }),
    });
  }

  private alarmOnFunctionErrors(fn: LambdaFunction): Alarm {
    return this.alarmOnFailure({
      alarmName: `${fn.name}-errors`,
      description: `An invocation of ${fn.name} threw an error`,
      metric: fn.metricErrors({ period: PERIOD }),
    });
  }

  // A failed assertion means a broken invariant, so it alarms on its own instead of hiding among errors.
  private alarmOnFailedAssertions(fn: LambdaFunction): Alarm {
    const filter = new MetricFilter(this, `${fn.node.id}AssertionFailures`, {
      logGroup: fn.logGroup,
      filterName: `${fn.name}-assertion-failures`,
      filterPattern: FilterPattern.stringValue(
        '$.outcome',
        '=',
        'assertion_failed',
      ),
      metricNamespace: ASSERTION_NAMESPACE,
      metricName: fn.name,
      metricValue: '1',
    });

    return this.alarmOnFailure({
      alarmName: `${fn.name}-assertion-failed`,
      description: `An invocation of ${fn.name} failed an assertion, so an invariant is broken`,
      metric: filter.metric({ period: PERIOD, statistic: 'Sum' }),
    });
  }

  private alarmOnFailure(failure: FailureMetric): Alarm {
    return new Alarm(this, failure.alarmName, {
      alarmName: failure.alarmName,
      alarmDescription: failure.description,
      metric: failure.metric,
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
  }

  private notifyOnAnyAlarm(name: string): void {
    const composite = new CompositeAlarm(this, 'AnyFailureAlarm', {
      compositeAlarmName: `${name}-any-failure`,
      alarmDescription: `One of the alarms of ${name} fired`,
      alarmRule: AlarmRule.anyOf(...this.alarms),
    });
    const action = new SnsAction(this.topic);
    composite.addAlarmAction(action);
    composite.addOkAction(action);
  }
}
