import { createHash, createHmac } from 'node:crypto';

export type Credentials = {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken: string | undefined;
};

export type UnsignedRequest = {
  readonly method: string;
  readonly url: URL;
  // Lower-case names. The signature covers them beside the host and the date.
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly region: string;
  readonly service: string;
  readonly credentials: Credentials;
  readonly signedAt: Date;
};

const sha256Hex = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex');

const hmac = (key: Buffer | string, value: string): Buffer =>
  createHmac('sha256', key).update(value, 'utf8').digest();

// SigV4 encodes every character outside the RFC 3986 unreserved set, which encodeURIComponent leaves alone.
const encodeRfc3986 = (value: string): string =>
  encodeURIComponent(value).replaceAll(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

// A service other than S3 signs each path segment encoded twice, and the URL has already encoded it once.
const canonicalPath = (url: URL): string =>
  url.pathname.split('/').map(encodeRfc3986).join('/');

const byCodePoint = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

// Sorts by the encoded name, then by the encoded value.
const canonicalQuery = (url: URL): string =>
  [...url.searchParams]
    .map(([name, value]) => ({
      name: encodeRfc3986(name),
      value: encodeRfc3986(value),
    }))
    .toSorted(
      (a, b) => byCodePoint(a.name, b.name) || byCodePoint(a.value, b.value),
    )
    .map(({ name, value }) => `${name}=${value}`)
    .join('&');

const amzDateOf = (signedAt: Date): string =>
  signedAt
    .toISOString()
    .replaceAll(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

// Returns every header of the request, signed for IAM authorisation such as at API Gateway.
export const signRequest = (
  request: UnsignedRequest,
): Record<string, string> => {
  const amzDate = amzDateOf(request.signedAt);
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${request.region}/${request.service}/aws4_request`;
  const headers: Record<string, string> = {
    ...request.headers,
    host: request.url.host,
    'x-amz-date': amzDate,
    ...(request.credentials.sessionToken === undefined
      ? {}
      : { 'x-amz-security-token': request.credentials.sessionToken }),
  };
  const names = Object.keys(headers).toSorted();
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    request.method,
    canonicalPath(request.url),
    canonicalQuery(request.url),
    ...names.map((name) => `${name}:${(headers[name] ?? '').trim()}`),
    '',
    signedHeaders,
    sha256Hex(request.body),
  ].join('\n');
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const signingKey = [
    date,
    request.region,
    request.service,
    'aws4_request',
  ].reduce<Buffer | string>(
    (key, part) => hmac(key, part),
    `AWS4${request.credentials.secretAccessKey}`,
  );
  const signature = hmac(signingKey, stringToSign).toString('hex');

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${request.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
};
