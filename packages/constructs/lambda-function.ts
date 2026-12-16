import { type Duration, RemovalPolicy } from 'aws-cdk-lib';
import {
  Architecture,
  type DurableConfig,
  LoggingFormat,
  Runtime,
  Tracing,
} from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

export type LambdaFunctionProps = {
  readonly description: string;
  // A path to the handler module, which exports `handler`.
  readonly entry: string;
  readonly functionName: string;
  readonly memorySize: number;
  readonly timeout: Duration;
  readonly environment?: Readonly<Record<string, string>>;
  // Makes the function durable, so it runs a long, multi-step execution from checkpoints.
  readonly durableConfig?: DurableConfig;
};

// ARCHITECTURE.md keeps Lambda logs for 30 days.
export const LOG_RETENTION = RetentionDays.ONE_MONTH;

// Some bundled CommonJS dependencies call require, which an ESM bundle lacks until the banner defines it.
const REQUIRE_BANNER =
  "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);";

export class LambdaFunction extends NodejsFunction {
  // The fixed function name, which alarms and metrics take as plain text rather than a token.
  public readonly name: string;

  public constructor(scope: Construct, id: string, props: LambdaFunctionProps) {
    const logGroup = new LogGroup(scope, `${id}LogGroup`, {
      logGroupName: `/aws/lambda/${props.functionName}`,
      retention: LOG_RETENTION,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    super(scope, id, {
      description: props.description,
      entry: props.entry,
      handler: 'handler',
      functionName: props.functionName,
      memorySize: props.memorySize,
      timeout: props.timeout,
      environment: { ...props.environment },
      durableConfig: props.durableConfig,
      runtime: Runtime.NODEJS_26_X,
      architecture: Architecture.ARM_64,
      tracing: Tracing.ACTIVE,
      logGroup,
      loggingFormat: LoggingFormat.JSON,
      bundling: {
        format: OutputFormat.ESM,
        minify: true,
        target: 'node26',
        mainFields: ['module', 'main'],
        banner: REQUIRE_BANNER,
        // The function runs the SDK versions the catalog pins, not the ones the runtime happens to ship.
        externalModules: [],
      },
    });
    this.name = props.functionName;
  }
}
