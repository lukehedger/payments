import { RemovalPolicy } from 'aws-cdk-lib';
import {
  AccessLogFormat,
  AuthorizationType,
  EndpointType,
  LambdaIntegration,
  LogGroupLogDestination,
  MethodLoggingLevel,
  RestApi,
} from 'aws-cdk-lib/aws-apigateway';
import {
  AnyPrincipal,
  ArnPrincipal,
  PolicyDocument,
  PolicyStatement,
} from 'aws-cdk-lib/aws-iam';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { LOG_RETENTION } from './lambda-function.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type ApiRoute = {
  readonly method: HttpMethod;
  // A path from the root, such as `/payments/{paymentId}`.
  readonly path: string;
  readonly handler: IFunction;
  // A public route skips the authoriser, so the handler must authenticate the request itself.
  readonly public?: boolean;
};

export type ApiCaller = {
  readonly principalArn: string;
  readonly methods: readonly HttpMethod[];
};

// IAM (SigV4) authorisation, which admits each caller to the protected routes of its methods.
export type IamAuthoriser = {
  readonly callers: readonly ApiCaller[];
};

export type ApiProps = {
  readonly restApiName: string;
  readonly description: string;
  readonly authoriser?: IamAuthoriser;
  readonly routes: readonly ApiRoute[];
};

export const STAGE_NAME = 'v1';

// A resource policy names paths with each path parameter as a wildcard.
const policyPathOf = (path: string): string => path.replace(/\{[^}]+\}/g, '*');

const invokeResourceOf = (route: ApiRoute): string =>
  `execute-api:/${STAGE_NAME}/${route.method}${policyPathOf(route.path)}`;

const describeRoute = (route: ApiRoute): string =>
  `${route.method} ${route.path}`;

export class Api extends Construct {
  public readonly restApi: RestApi;

  public constructor(scope: Construct, id: string, props: ApiProps) {
    super(scope, id);
    const protectedRoutes = props.routes.filter((route) => !route.public);
    const [unguarded] = protectedRoutes;
    if (props.authoriser === undefined && unguarded !== undefined) {
      throw new Error(
        `Api ${props.restApiName} has no authoriser, so route ${describeRoute(unguarded)} must not be protected. Give the API an authoriser or mark the route public.`,
      );
    }

    this.restApi = this.createRestApi(props);
    for (const route of props.routes) this.addRoute(route);
  }

  private createRestApi(props: ApiProps): RestApi {
    const accessLogs = new LogGroup(this, 'AccessLogGroup', {
      logGroupName: `/aws/apigateway/${props.restApiName}/access`,
      retention: LOG_RETENTION,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    return new RestApi(this, 'RestApi', {
      restApiName: props.restApiName,
      description: props.description,
      endpointTypes: [EndpointType.REGIONAL],
      cloudWatchRole: true,
      cloudWatchRoleRemovalPolicy: RemovalPolicy.DESTROY,
      policy: this.createResourcePolicy(props),
      deployOptions: {
        stageName: STAGE_NAME,
        description: `The live stage of ${props.restApiName}`,
        tracingEnabled: true,
        metricsEnabled: true,
        loggingLevel: MethodLoggingLevel.ERROR,
        // Payloads stay out of the logs, because a request can hold a card token.
        dataTraceEnabled: false,
        accessLogDestination: new LogGroupLogDestination(accessLogs),
        accessLogFormat: AccessLogFormat.jsonWithStandardFields(),
      },
    });
  }

  // A REST API with a resource policy refuses every request the policy does not allow.
  private createResourcePolicy(props: ApiProps): PolicyDocument {
    const publicRoutes = props.routes.filter((route) => route.public);
    const callerStatements = (props.authoriser?.callers ?? []).flatMap(
      (caller) => {
        const resources = props.routes
          .filter(
            (route) => !route.public && caller.methods.includes(route.method),
          )
          .map(invokeResourceOf);
        if (resources.length === 0) return [];

        return [
          new PolicyStatement({
            principals: [new ArnPrincipal(caller.principalArn)],
            actions: ['execute-api:Invoke'],
            resources,
          }),
        ];
      },
    );
    const publicStatements =
      publicRoutes.length === 0
        ? []
        : [
            new PolicyStatement({
              principals: [new AnyPrincipal()],
              actions: ['execute-api:Invoke'],
              resources: publicRoutes.map(invokeResourceOf),
            }),
          ];

    return new PolicyDocument({
      statements: [...callerStatements, ...publicStatements],
    });
  }

  private addRoute(route: ApiRoute): void {
    this.restApi.root
      .resourceForPath(route.path)
      .addMethod(route.method, new LambdaIntegration(route.handler), {
        authorizationType: route.public
          ? AuthorizationType.NONE
          : AuthorizationType.IAM,
      });
  }
}
