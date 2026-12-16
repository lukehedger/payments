// The Claude Code mod imports this module, so it imports no Node or npm module.

// The AWS CLI operations that read and change nothing, by service.
export const READ_OPERATIONS: Readonly<Record<string, readonly RegExp[]>> = {
  apigateway: [/^get-/u],
  appconfig: [/^(?:get-|list-)/u],
  appconfigdata: [/^(?:get-|list-)/u],
  cloudformation: [/^(?:describe-|detect-|get-|list-)/u],
  cloudwatch: [
    /^(?:describe-alarms|get-metric-data|get-metric-statistics|list-metrics)$/u,
  ],
  'cognito-idp': [/^(?:describe-|get-|list-)/u],
  dynamodb: [/^(?:batch-get-item|describe-table|get-item|query)$/u],
  events: [/^(?:describe-|list-)/u],
  iam: [/^(?:get-|list-|simulate-)/u],
  kms: [/^(?:describe-|get-|list-)/u],
  lambda: [/^(?:get-|list-)/u],
  logs: [
    /^(?:describe-log-groups|filter-log-events|get-log-events|get-query-results|start-live-tail|start-query)$/u,
  ],
  s3: [/^(?:get-|list-)/u],
  s3api: [/^(?:get-|list-)/u],
  secretsmanager: [/^(?:describe-|list-)/u],
  sqs: [/^(?:get-|list-)/u],
  stepfunctions: [/^(?:describe-|get-|list-)/u],
  sts: [/^get-caller-identity$/u],
  xray: [/^(?:batch-get-|get-)/u],
};
