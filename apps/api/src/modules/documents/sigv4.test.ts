import { describe, expect, it } from 'vitest';
import { amzDate, canonicalQuery, sha256Hex, signRequest, uriEncode } from './sigv4.js';

/** Vectors from the AWS SigV4 test suite (as shipped in awslabs/aws-c-auth, tests/aws-signing-test-suite/v4). */
const creds = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };
const scope = { region: 'us-east-1', service: 'service', date: new Date('2015-08-30T12:36:00Z') };
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('SigV4 signer', () => {
  it('get-vanilla', () => {
    const s = signRequest({ method: 'GET', path: '/', headers: { host: 'example.amazonaws.com' }, payloadHash: sha256Hex('') }, scope, creds);
    expect(s.canonicalRequest).toBe(['GET', '/', '', 'host:example.amazonaws.com', 'x-amz-date:20150830T123600Z', '', 'host;x-amz-date', EMPTY].join('\n'));
    expect(s.stringToSign).toBe(['AWS4-HMAC-SHA256', '20150830T123600Z', '20150830/us-east-1/service/aws4_request', 'bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63'].join('\n'));
    expect(s.signature).toBe('5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
    expect(s.headers['authorization']).toBe('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  });

  it('post-vanilla', () => {
    const s = signRequest({ method: 'POST', path: '/', headers: { host: 'example.amazonaws.com' }, payloadHash: EMPTY }, scope, creds);
    expect(s.stringToSign.split('\n')[3]).toBe('553f88c9e4d10fc9e109e2aeb65f030801b70c2f6468faca261d401ae622fc87');
    expect(s.signature).toBe('5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b');
  });

  it('get-vanilla-query-order-key-case', () => {
    const s = signRequest({ method: 'GET', path: '/', query: [['Param2', 'value2'], ['Param1', 'value1']], headers: { host: 'example.amazonaws.com' }, payloadHash: EMPTY }, scope, creds);
    expect(s.canonicalRequest.split('\n')[2]).toBe('Param1=value1&Param2=value2');
    expect(s.stringToSign.split('\n')[3]).toBe('816cd5b414d056048ba4f7c5386d6e0533120fb1fcfa93762cf0fc39e2cf19e0');
    expect(s.signature).toBe('b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500');
  });

  it('post-x-www-form-urlencoded (signed body, x-amz-content-sha256 as S3 uses it)', () => {
    const hash = sha256Hex('Param1=value1');
    expect(hash).toBe('9095672bbd1f56dfc5b65f3e153adc8731a4a654192329106275f4c7b24d0b6e');
    const s = signRequest(
      { method: 'POST', path: '/', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Host: 'example.amazonaws.com', 'Content-Length': '13', 'x-amz-content-sha256': hash }, payloadHash: hash },
      scope,
      creds,
    );
    expect(s.canonicalRequest).toBe(
      ['POST', '/', '', 'content-length:13', 'content-type:application/x-www-form-urlencoded', 'host:example.amazonaws.com', `x-amz-content-sha256:${hash}`, 'x-amz-date:20150830T123600Z', '', 'content-length;content-type;host;x-amz-content-sha256;x-amz-date', hash].join('\n'),
    );
    expect(s.stringToSign.split('\n')[3]).toBe('b1edd1d03544c25390e32085d55b57acc9a3961bb59415ff86c45c3d89d16cfb');
    expect(s.signature).toBe('d3875051da38690788ef43de4db0d8f280229d82040bfac253562e56c3f20e0b');
  });

  it('encodes like RFC 3986 and formats dates', () => {
    expect(uriEncode('a b/c+d~e_f.g-h*', true)).toBe('a%20b/c%2Bd~e_f.g-h%2A');
    expect(uriEncode('a/b')).toBe('a%2Fb');
    expect(uriEncode('ü')).toBe('%C3%BC');
    expect(canonicalQuery([['b', '2'], ['a', 'x y'], ['a', '1']])).toBe('a=1&a=x%20y&b=2');
    expect(amzDate(new Date('2026-12-27T08:05:09.123Z'))).toBe('20261227T080509Z');
  });

  it('adds the session token for temporary credentials and needs a host', () => {
    const s = signRequest({ method: 'GET', path: '/', headers: { host: 'h' }, payloadHash: EMPTY }, scope, { ...creds, sessionToken: 'tok' });
    expect(s.headers['x-amz-security-token']).toBe('tok');
    expect(s.headers['authorization']).toContain('SignedHeaders=host;x-amz-date;x-amz-security-token');
    expect(() => signRequest({ method: 'GET', path: '/', headers: {}, payloadHash: EMPTY }, scope, creds)).toThrow();
  });
});
