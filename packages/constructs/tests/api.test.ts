import { describe, expect, test } from 'bun:test';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Api, type ApiProps } from '../index.ts';
import { createTestFunction, createTestStack } from './fixtures/stack.ts';

const ORDER_ROLE = 'arn:aws:iam::111111111111:role/order';
const FINANCE_ROLE = 'arn:aws:iam::222222222222:role/finance';

const synthesiseApi = (
  authoriser: ApiProps['authoriser'],
  withProtectedRoute = true,
): Template => {
  const stack = createTestStack();
  const handler = createTestFunction(stack, 'test-handler');
  new Api(stack, 'TestApi', {
    restApiName: 'test-api',
    description: 'Answers the construct tests',
    authoriser,
    routes: [
      ...(withProtectedRoute
        ? [
            { method: 'GET' as const, path: '/items/{itemId}', handler },
            { method: 'POST' as const, path: '/items', handler },
          ]
        : []),
      { method: 'POST', path: '/hooks', handler, public: true },
    ],
  });
  return Template.fromStack(stack);
};

const authoriser = {
  callers: [
    { principalArn: ORDER_ROLE, methods: ['GET', 'POST'] as const },
    { principalArn: FINANCE_ROLE, methods: ['GET'] as const },
  ],
};

describe('Api', () => {
  test('fails the synth when a protected route has no authoriser', () => {
    expect(() => synthesiseApi(undefined)).toThrow(
      'Api test-api has no authoriser, so route GET /items/{itemId} must not be protected',
    );
  });

  test('builds an API of public routes only without an authoriser', () => {
    synthesiseApi(undefined, false).resourceCountIs(
      'AWS::ApiGateway::Method',
      1,
    );
  });

  test('puts each protected route behind IAM and leaves a public route open', () => {
    const template = synthesiseApi(authoriser);

    template.resourcePropertiesCountIs(
      'AWS::ApiGateway::Method',
      { AuthorizationType: 'AWS_IAM' },
      2,
    );
    template.resourcePropertiesCountIs(
      'AWS::ApiGateway::Method',
      { AuthorizationType: 'NONE' },
      1,
    );
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'POST',
      Integration: Match.objectLike({ Type: 'AWS_PROXY' }),
    });
  });

  test('admits each caller to the protected routes of its methods and anyone to a public route', () => {
    synthesiseApi(authoriser).hasResourceProperties(
      'AWS::ApiGateway::RestApi',
      {
        Name: 'test-api',
        Policy: {
          Statement: [
            Match.objectLike({
              Principal: { AWS: ORDER_ROLE },
              Resource: [
                'execute-api:/v1/GET/items/*',
                'execute-api:/v1/POST/items',
              ],
            }),
            Match.objectLike({
              Principal: { AWS: FINANCE_ROLE },
              Resource: 'execute-api:/v1/GET/items/*',
            }),
            Match.objectLike({
              Principal: { AWS: '*' },
              Resource: 'execute-api:/v1/POST/hooks',
            }),
          ],
        },
      },
    );
  });

  test('traces the stage and writes JSON access logs without payloads', () => {
    const template = synthesiseApi(authoriser);

    template.hasResourceProperties('AWS::ApiGateway::Stage', {
      StageName: 'v1',
      TracingEnabled: true,
      AccessLogSetting: Match.objectLike({
        Format: Match.stringLikeRegexp('"requestId":"\\$context.requestId"'),
      }),
      MethodSettings: [Match.objectLike({ DataTraceEnabled: false })],
    });
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/apigateway/test-api/access',
      RetentionInDays: 30,
    });
  });

  test('lets API Gateway invoke each route handler', () => {
    synthesiseApi(authoriser).hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunction',
      Principal: 'apigateway.amazonaws.com',
    });
  });
});
