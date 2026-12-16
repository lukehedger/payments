import { describe, test } from 'bun:test';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Table } from '../index.ts';
import { createTestStack } from './fixtures/stack.ts';

const synthesiseTable = (deletionProtection: boolean): Template => {
  const stack = createTestStack();
  new Table(stack, 'TestTable', {
    tableName: 'test-table',
    partitionKey: { name: 'PK', type: AttributeType.STRING },
    deletionProtection,
  });
  return Template.fromStack(stack);
};

describe('Table', () => {
  test('bills on demand with recovery and an AWS managed key', () => {
    synthesiseTable(true).hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      TableName: 'test-table',
      BillingMode: 'PAY_PER_REQUEST',
      SSESpecification: { SSEEnabled: true, SSEType: 'KMS' },
      Replicas: [
        Match.objectLike({
          PointInTimeRecoverySpecification: {
            PointInTimeRecoveryEnabled: true,
            RecoveryPeriodInDays: 35,
          },
          SSESpecification: Match.absent(),
        }),
      ],
    });
  });

  test('retains a protected table when the stack is deleted', () => {
    synthesiseTable(true).hasResource('AWS::DynamoDB::GlobalTable', {
      DeletionPolicy: 'Retain',
      Properties: Match.objectLike({
        Replicas: [Match.objectLike({ DeletionProtectionEnabled: true })],
      }),
    });
  });

  test('deletes an unprotected table with the stack', () => {
    synthesiseTable(false).hasResource('AWS::DynamoDB::GlobalTable', {
      DeletionPolicy: 'Delete',
    });
  });
});
