import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';

export type SecretReaderDeps = {
  readonly secretId: string;
  readonly clock: () => Date;
  readonly client?: Pick<SecretsManagerClient, 'send'>;
  readonly cacheMs?: number;
};

const DEFAULT_CACHE_MS = 5 * 60 * 1000;

// A warm Lambda reuses the secret for a while, so each invocation does not call Secrets Manager.
export const createSecretReader = (
  deps: SecretReaderDeps,
): (() => Promise<string>) => {
  const client = deps.client ?? new SecretsManagerClient({});
  const cache: { value?: Promise<string>; until: number } = { until: 0 };

  const fetchSecret = async (): Promise<string> => {
    const { SecretString } = await client.send(
      new GetSecretValueCommand({ SecretId: deps.secretId }),
    );
    if (SecretString === undefined) {
      throw new Error(`Secret ${deps.secretId} holds no string`);
    }
    return SecretString;
  };

  return () => {
    const now = deps.clock().getTime();
    if (cache.value !== undefined && now < cache.until) return cache.value;
    const value = fetchSecret().catch((error: unknown) => {
      cache.until = 0;
      throw error;
    });
    cache.value = value;
    cache.until = now + (deps.cacheMs ?? DEFAULT_CACHE_MS);

    return value;
  };
};
