import { describe } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  createDynamoPaymentStore,
  createInMemoryPaymentStore,
} from '../index.ts';
import { describePaymentStoreContract } from './contract/payment-store.ts';

describePaymentStoreContract('in-memory', {
  createStore: (deps) => createInMemoryPaymentStore(deps),
  newId: () => randomUUID(),
});

// Runs only against a real table, such as DynamoDB Local, named by these variables.
const endpoint = process.env.DYNAMODB_ENDPOINT;
const tableName = process.env.PAYMENTS_TABLE_NAME;

describe.if(endpoint !== undefined && tableName !== undefined)(
  'DynamoDB',
  () => {
    const client = DynamoDBDocumentClient.from(
      new DynamoDBClient({ endpoint }),
    );
    describePaymentStoreContract('DynamoDB', {
      createStore: (deps) =>
        createDynamoPaymentStore({
          ...deps,
          client,
          tableName: tableName ?? '',
          // The suite wrote every event it reads back, so the test trusts their shape.
          parseEvent: (value) => value as never,
        }),
      newId: () => randomUUID(),
    });
  },
);
