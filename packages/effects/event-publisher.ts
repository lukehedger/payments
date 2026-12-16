import {
  EventBridgeClient,
  PutEventsCommand,
} from '@aws-sdk/client-eventbridge';
import { IntegrationError } from '@payments/errors';

export type OutgoingEvent = {
  readonly detailType: string;
  readonly detail: Readonly<Record<string, string | number | undefined>>;
};

export type PublishEvent = (event: OutgoingEvent) => Promise<void>;

export type EventPublisherDeps = {
  readonly busName: string;
  readonly source: string;
  readonly client?: Pick<EventBridgeClient, 'send'>;
};

export const createEventPublisher = (
  deps: EventPublisherDeps,
): PublishEvent => {
  const client = deps.client ?? new EventBridgeClient({});

  return async ({ detailType, detail }) => {
    const { FailedEntryCount } = await client.send(
      new PutEventsCommand({
        Entries: [
          {
            EventBusName: deps.busName,
            Source: deps.source,
            DetailType: detailType,
            Detail: JSON.stringify(detail),
          },
        ],
      }),
    );
    // PutEvents answers success even when an entry failed, so the count is the only sign.
    if (FailedEntryCount !== undefined && FailedEntryCount > 0) {
      throw new IntegrationError('eventbridge', {
        cause: new Error(`Publishing ${detailType} failed`),
      });
    }
  };
};
