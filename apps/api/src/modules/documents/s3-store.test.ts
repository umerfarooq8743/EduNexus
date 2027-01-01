import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3BlobStore, StorageUnavailableError } from './s3-store.js';
import { sha256Hex, signRequest } from './sigv4.js';

const creds = { accessKeyId: 'AKIDTEST', secretAccessKey: 'secret-key-for-tests' };
const objects = new Map<string, Buffer>();
const seen: { method: string; url: string; headers: IncomingMessage['headers'] }[] = [];
let server: Server;
let endpoint: string;
let refuse = false;

/** A fake S3: checks each request's SigV4 signature and payload hash, then stores objects in memory. */
beforeAll(async () => {
  server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const body = Buffer.concat(parts);
      seen.push({ method: req.method!, url: req.url!, headers: req.headers });
      const auth = String(req.headers['authorization'] ?? '');
      const signedNames = /SignedHeaders=([^,]+)/.exec(auth)?.[1]?.split(';') ?? [];
      const headers = Object.fromEntries(signedNames.filter((n) => n !== 'x-amz-date').map((n) => [n, String(req.headers[n])]));
      const expected = signRequest({ method: req.method!, path: req.url!, headers, payloadHash: String(req.headers['x-amz-content-sha256']) }, { region: 'us-east-1', service: 's3', date: new Date(Date.UTC(2026, 11, 27, 8, 0, 0)) }, creds);
      if (refuse || auth !== expected.headers['authorization'] || sha256Hex(body) !== req.headers['x-amz-content-sha256']) {
        res.writeHead(403, { 'content-type': 'application/xml' }).end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
        return;
      }
      if (req.method === 'PUT') objects.set(req.url!, body);
      if (req.method === 'DELETE') objects.delete(req.url!);
      if (req.method === 'GET') {
        const o = objects.get(req.url!);
        if (!o) return void res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
        return void res.writeHead(200).end(o);
      }
      res.writeHead(req.method === 'DELETE' ? 204 : 200).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const store = () => new S3BlobStore({ endpoint, region: 'us-east-1', bucket: 'docs', ...creds, forcePathStyle: true }, fetch, () => new Date(Date.UTC(2026, 11, 27, 8, 0, 0)));

describe('S3 document store', () => {
  it('builds path-style and virtual-hosted URLs', () => {
    const aws = new S3BlobStore({ region: 'eu-west-1', bucket: 'school-docs', ...creds, forcePathStyle: false });
    expect(aws.objectUrl('org/a b')).toEqual({ url: 'https://school-docs.s3.eu-west-1.amazonaws.com/org/a%20b', host: 'school-docs.s3.eu-west-1.amazonaws.com', path: '/org/a%20b' });
    const minio = new S3BlobStore({ endpoint: 'http://minio:9000/', region: 'us-east-1', bucket: 'docs', ...creds, forcePathStyle: true });
    expect(minio.objectUrl('org/key')).toEqual({ url: 'http://minio:9000/docs/org/key', host: 'minio:9000', path: '/docs/org/key' });
  });

  it('puts, gets and deletes signed, private objects', async () => {
    const s = store();
    const data = Buffer.from('%PDF-1.7 hello');
    await s.put('org-1/file-1', data);
    const put = seen.at(-1)!;
    expect(put).toMatchObject({ method: 'PUT', url: '/docs/org-1/file-1' });
    expect(put.headers['authorization']).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDTEST\/20261227\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(put.headers['x-amz-acl']).toBeUndefined();
    expect(JSON.stringify(put.headers)).not.toContain(creds.secretAccessKey);
    expect((await s.get('org-1/file-1'))!.equals(data)).toBe(true);
    expect(await s.get('org-1/missing')).toBeNull();
    await s.delete('org-1/file-1');
    expect(await s.get('org-1/file-1')).toBeNull();
    await s.delete('org-1/file-1'); // already gone is fine
  });

  it('reports refusals and unreachable storage without secrets', async () => {
    refuse = true;
    const err = await store()
      .put('org-1/x', Buffer.from('x'))
      .catch((e: unknown) => e);
    refuse = false;
    expect(err).toBeInstanceOf(StorageUnavailableError);
    expect((err as Error).message).toBe('Cloud storage refused to store the file (HTTP 403 SignatureDoesNotMatch).');
    const wrong = new S3BlobStore({ endpoint, region: 'us-east-1', bucket: 'docs', accessKeyId: 'AKIDTEST', secretAccessKey: 'wrong', forcePathStyle: true });
    await expect(wrong.get('org-1/x')).rejects.toThrow(/HTTP 403/);
    const down = new S3BlobStore({ endpoint: 'http://127.0.0.1:1', region: 'us-east-1', bucket: 'docs', ...creds, forcePathStyle: true, timeoutMs: 2000 });
    await expect(down.get('k')).rejects.toThrow(/could not be reached/);
  });
});
