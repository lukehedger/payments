import { RemovalPolicy } from 'aws-cdk-lib';
import {
  Billing,
  TableEncryptionV2,
  TableV2,
  type TablePropsV2,
} from 'aws-cdk-lib/aws-dynamodb';
import type { Construct } from 'constructs';

export type TableProps = Omit<
  TablePropsV2,
  | 'billing'
  | 'encryption'
  | 'pointInTimeRecovery'
  | 'pointInTimeRecoverySpecification'
  | 'removalPolicy'
  | 'tableName'
  | 'deletionProtection'
> & {
  readonly tableName: string;
  // A protected table is also retained when the stack is deleted, so its data outlives the stack.
  readonly deletionProtection: boolean;
};

// ARCHITECTURE.md keeps point-in-time recovery for 35 days, the most DynamoDB allows.
export const RECOVERY_PERIOD_DAYS = 35;

export class Table extends TableV2 {
  public constructor(scope: Construct, id: string, props: TableProps) {
    super(scope, id, {
      ...props,
      billing: Billing.onDemand(),
      encryption: TableEncryptionV2.awsManagedKey(),
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: true,
        recoveryPeriodInDays: RECOVERY_PERIOD_DAYS,
      },
      removalPolicy: props.deletionProtection
        ? RemovalPolicy.RETAIN
        : RemovalPolicy.DESTROY,
    });
  }
}
