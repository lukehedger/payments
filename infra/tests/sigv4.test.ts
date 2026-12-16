import { describe, expect, test } from 'bun:test';
import { signRequest, type UnsignedRequest } from '../smoke/sigv4.ts';

// The request, credentials and signature of the worked example in the AWS SigV4 documentation.
const listUsers: UnsignedRequest = {
  method: 'GET',
  url: new URL(
    'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08',
  ),
  headers: {
    'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
  },
  body: '',
  region: 'us-east-1',
  service: 'iam',
  credentials: {
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    sessionToken: undefined,
  },
  signedAt: new Date('2015-08-30T12:36:00Z'),
};

const signatureOf = (headers: Record<string, string>): string | undefined =>
  /Signature=([0-9a-f]+)$/.exec(headers['authorization'] ?? '')?.[1];

describe('signRequest', () => {
  test('signs the request as the AWS documentation does', () => {
    const headers = signRequest(listUsers);

    expect(headers).toEqual({
      'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
      host: 'iam.amazonaws.com',
      'x-amz-date': '20150830T123600Z',
      authorization:
        'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
    });
  });

  test('signs the query parameters in name order', () => {
    const reordered = signRequest({
      ...listUsers,
      url: new URL(
        'https://iam.amazonaws.com/?Version=2010-05-08&Action=ListUsers',
      ),
    });

    expect(signatureOf(reordered)).toBe(signatureOf(signRequest(listUsers)));
  });

  test('signs the session token of temporary credentials', () => {
    const headers = signRequest({
      ...listUsers,
      credentials: { ...listUsers.credentials, sessionToken: 'session-token' },
    });

    expect(headers['x-amz-security-token']).toBe('session-token');
    expect(headers['authorization']).toContain(
      'SignedHeaders=content-type;host;x-amz-date;x-amz-security-token,',
    );
  });

  test('signs the body', () => {
    const signed = signRequest({ ...listUsers, body: '{}' });

    expect(signatureOf(signed)).not.toBe(signatureOf(signRequest(listUsers)));
  });
});
