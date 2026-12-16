import { App } from 'aws-cdk-lib';
import { PaymentsStack } from './stack.ts';

const requireEnvironment = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(
      `Environment variable ${name} is not set. Set it before you run the CDK app.`,
    );
  }

  return value;
};

const app = new App();

new PaymentsStack(app, 'PaymentsStack', {
  stackName: 'payments',
  description:
    'Takes card and bank-transfer payments and settles them with the acquirer',
  env: {
    account: requireEnvironment('CDK_DEFAULT_ACCOUNT'),
    region: requireEnvironment('CDK_DEFAULT_REGION'),
  },
  acquirerBaseUrl: requireEnvironment('ACQUIRER_BASE_URL'),
  orderService: {
    roleArn: requireEnvironment('ORDER_SERVICE_ROLE_ARN'),
    eventBusArn: requireEnvironment('ORDER_SERVICE_EVENT_BUS_ARN'),
  },
  financeService: {
    roleArn: requireEnvironment('FINANCE_SERVICE_ROLE_ARN'),
    eventBusArn: requireEnvironment('FINANCE_SERVICE_EVENT_BUS_ARN'),
  },
});
