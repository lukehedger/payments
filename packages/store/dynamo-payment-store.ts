import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  TransactionCanceledException,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  type QueryCommandInput,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type {
  Append,
  AppendResult,
  EventStream,
  StoredEvent,
} from './event-sourcing.ts';
import {
  IDEMPOTENCY_RECORD_TTL_MS,
  type IdempotencyClaim,
  type IdempotencyRecord,
  type PaymentStore,
  type PaymentStoreDeps,
} from './payment-store.ts';

export type DynamoPaymentStoreDeps<Event> = PaymentStoreDeps<Event> & {
  readonly tableName: string;
  // Parses each stored event, so the caller never receives a value the store has not checked.
  readonly parseEvent: (value: unknown) => Event;
  readonly client?: DynamoDBDocumentClient;
};

// DOMAIN.md section 2.5 sets the keys.
const paymentKey = (paymentId: string): string => `PAYMENT#${paymentId}`;
const eventKey = (sequence: number): string =>
  `EVENT#${String(sequence).padStart(10, '0')}`;
const orderKey = (orderId: string): string => `ORDER#${orderId}`;
const transferKey = (reference: string): string => `TRANSFER#${reference}`;
const idempotencyKeyOf = (key: string): string => `IDEMPOTENCY#${key}`;
const ORDER_INDEX = 'GSI1';

const storedEventItemSchema = z.object({
  sequence: z.int().positive(),
  recordedAt: z.string(),
  idempotencyKey: z.string().optional(),
  event: z.unknown(),
});
const orderEntrySchema = z.object({ PK: z.string().startsWith('PAYMENT#') });
const transferItemSchema = z.object({ paymentId: z.string() });
const idempotencyItemSchema = z.object({
  paymentId: z.string(),
  requestHash: z.string(),
});

// Another writer won when a condition failed or a transaction touched the same item.
const isLostRace = (error: unknown): boolean =>
  error instanceof TransactionCanceledException &&
  (error.CancellationReasons ?? []).some(
    ({ Code }) =>
      Code === 'ConditionalCheckFailed' || Code === 'TransactionConflict',
  );

export const createDynamoPaymentStore = <Event>(
  deps: DynamoPaymentStoreDeps<Event>,
): PaymentStore<Event> => {
  const client =
    deps.client ?? DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const { tableName: TableName } = deps;

  const queryAll = async (
    input: QueryCommandInput,
    startKey?: Record<string, unknown>,
  ): Promise<readonly unknown[]> => {
    const page = await client.send(
      new QueryCommand({ ...input, ExclusiveStartKey: startKey }),
    );
    const items = page.Items ?? [];
    if (page.LastEvaluatedKey === undefined) return items;

    return [...items, ...(await queryAll(input, page.LastEvaluatedKey))];
  };

  const read = async (paymentId: string): Promise<EventStream<Event>> => {
    const items = await queryAll({
      TableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :event)',
      ExpressionAttributeValues: {
        ':pk': paymentKey(paymentId),
        ':event': 'EVENT#',
      },
      ConsistentRead: true,
    });
    const events: readonly StoredEvent<Event>[] = items.map((item) => {
      const stored = storedEventItemSchema.parse(item);
      return {
        sequence: stored.sequence,
        recordedAt: stored.recordedAt,
        idempotencyKey: stored.idempotencyKey,
        event: deps.parseEvent(stored.event),
      };
    });

    return { version: events.at(-1)?.sequence ?? 0, events };
  };

  const append = async (
    paymentId: string,
    { expectedVersion, idempotencyKey, events }: Append<Event>,
  ): Promise<AppendResult> => {
    if (events.length === 0) {
      return { outcome: 'appended', version: expectedVersion };
    }
    const [first] = events;
    const index =
      expectedVersion === 0 && first !== undefined
        ? deps.indexOf(first)
        : undefined;
    const recordedAt = deps.clock().toISOString();

    // Each event takes the next sequence only if no item holds it, so a stale writer loses the race.
    const eventPuts = events.map((event, position) => {
      const sequence = expectedVersion + position + 1;
      return {
        Put: {
          TableName,
          Item: {
            PK: paymentKey(paymentId),
            SK: eventKey(sequence),
            sequence,
            recordedAt,
            ...(idempotencyKey !== undefined && { idempotencyKey }),
            event,
            ...(sequence === 1 &&
              index !== undefined && {
                GSI1PK: orderKey(index.orderId),
                GSI1SK: index.initiatedAt,
              }),
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      };
    });
    const reference = index?.transferReference;
    const transferPut =
      reference === undefined
        ? []
        : [
            {
              Put: {
                TableName,
                Item: {
                  PK: transferKey(reference),
                  SK: transferKey(reference),
                  paymentId,
                },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ];

    const written = await client
      .send(
        new TransactWriteCommand({
          TransactItems: [...eventPuts, ...transferPut],
        }),
      )
      .then(
        () => true,
        (error: unknown) => {
          if (isLostRace(error)) return false;
          throw error;
        },
      );
    if (!written) return { outcome: 'conflict' };

    return { outcome: 'appended', version: expectedVersion + events.length };
  };

  const findPaymentsOfOrder = async (
    orderId: string,
  ): Promise<readonly string[]> => {
    const items = await queryAll({
      TableName,
      IndexName: ORDER_INDEX,
      KeyConditionExpression: 'GSI1PK = :order',
      ExpressionAttributeValues: { ':order': orderKey(orderId) },
      ProjectionExpression: 'PK',
    });

    return items.map((item) =>
      orderEntrySchema.parse(item).PK.slice('PAYMENT#'.length),
    );
  };

  const findPaymentOfTransfer = async (
    transferReference: string,
  ): Promise<string | undefined> => {
    const key = transferKey(transferReference);
    const { Item } = await client.send(
      new GetCommand({ TableName, Key: { PK: key, SK: key } }),
    );
    if (Item === undefined) return undefined;

    return transferItemSchema.parse(Item).paymentId;
  };

  const claimIdempotencyKey = async (
    key: string,
    record: IdempotencyRecord,
  ): Promise<IdempotencyClaim> => {
    const itemKey = idempotencyKeyOf(key);
    const now = deps.clock().getTime();
    const nowSeconds = Math.floor(now / 1000);

    // DynamoDB deletes an expired item some time after its TTL, so the condition treats it as gone already.
    const claimed = await client
      .send(
        new PutCommand({
          TableName,
          Item: {
            PK: itemKey,
            SK: itemKey,
            ...record,
            ttl: Math.floor((now + IDEMPOTENCY_RECORD_TTL_MS) / 1000),
          },
          ConditionExpression: 'attribute_not_exists(PK) OR #ttl < :now',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':now': nowSeconds },
        }),
      )
      .then(
        () => true,
        (error: unknown) => {
          if (error instanceof ConditionalCheckFailedException) return false;
          throw error;
        },
      );
    if (claimed) return { outcome: 'claimed' };

    const { Item } = await client.send(
      new GetCommand({
        TableName,
        Key: { PK: itemKey, SK: itemKey },
        ConsistentRead: true,
      }),
    );
    const { paymentId, requestHash } = idempotencyItemSchema.parse(Item);

    return { outcome: 'held', record: { paymentId, requestHash } };
  };

  return {
    read,
    append,
    findPaymentsOfOrder,
    findPaymentOfTransfer,
    claimIdempotencyKey,
  };
};
