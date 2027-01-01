import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EICAR, fakeClamd, fakeS3 } from './fakes.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

/**
 * Uploads with ClamAV scanning on and S3 storage, against a fake clamd and a fake S3 started here
 * (no real ClamAV or bucket is used).
 */
let t: TestApp;
let org: OrgFixture;
let admin: Client;
let clamd: Awaited<ReturnType<typeof fakeClamd>>;
let s3: Awaited<ReturnType<typeof fakeS3>>;
const pdf = (text: string) => Buffer.from(`%PDF-1.7\n${text}\n%%EOF`);
const SECRET = 'fake-secret-key-1234567890';

beforeAll(async () => {
  clamd = await fakeClamd();
  s3 = await fakeS3();
  // Read once by loadEnv when the app starts.
  Object.assign(process.env, { CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String(clamd.port), CLAMAV_TIMEOUT_MS: '2000', DOCUMENTS_STORAGE: 's3', S3_ENDPOINT: s3.endpoint, S3_REGION: 'us-east-1', S3_BUCKET: 'school-docs', S3_ACCESS_KEY_ID: 'AKIDFAKE', S3_SECRET_ACCESS_KEY: SECRET, S3_FORCE_PATH_STYLE: 'true' });
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  admin = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }])).email);
});
afterAll(async () => {
  await t.close();
  s3.server.closeAllConnections();
    await new Promise<void>((r) => s3.server.close(() => r()));
  await new Promise<void>((r) => clamd.server.close(() => r()));
});

const upload = (data: Buffer, title = 'Paper') => admin.upload('/documents', { title, category: 'POLICY', campusId: org.campuses.a }, data, 'file.pdf');
const download = (id: string) =>
  admin
    .post(`/documents/${id}/download`)
    .buffer(true)
    .parse((r, done) => {
      const parts: Buffer[] = [];
      r.on('data', (c: Buffer) => parts.push(Buffer.from(c)));
      r.on('end', () => done(null, Buffer.concat(parts)));
    });

describe('document uploads with virus scanning and S3 storage', () => {
  let id = '';

  it('scans a clean file and keeps it in the bucket, private and checksummed', async () => {
    const data = pdf('clean');
    const res = await upload(data);
    expect(res.status).toBe(201);
    id = res.body.id;
    expect(clamd.received.at(-1)!.equals(data)).toBe(true);
    const doc = await t.prisma.document.findUniqueOrThrow({ where: { id } });
    expect(doc.storageBackend).toBe('S3');
    const put = s3.requests.find((r) => r.method === 'PUT')!;
    expect(put.url).toBe(`/school-docs/${doc.storageKey}`);
    expect(put.headers['x-amz-acl']).toBeUndefined();
    expect(String(put.headers['authorization'])).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDFAKE\//);
    expect(JSON.stringify(s3.requests)).not.toContain(SECRET);
    expect(s3.objects.get(put.url)!.equals(data)).toBe(true);
    // Downloads still go through the API (and its permission checks), never to the bucket directly.
    const got = await download(id);
    expect(got.status).toBe(200);
    expect((got.body as Buffer).equals(data)).toBe(true);
  });

  it('refuses an infected file, stores nothing and audits the refusal', async () => {
    const before = s3.objects.size;
    const res = await upload(pdf(EICAR), 'Infected');
    expect(res.status).toBe(422);
    expect(res.body.message).toBe('This file contains a virus (Eicar-Test-Signature) and was not saved.');
    expect(s3.objects.size).toBe(before);
    expect(await t.prisma.document.count({ where: { organizationId: org.organizationId, title: 'Infected' } })).toBe(0);
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { organizationId: org.organizationId, module: 'documents', action: 'REJECT' } });
    expect(audit.summary).toContain('Eicar-Test-Signature');
  });

  it('detects damage in the bucket and deletes the object with the record', async () => {
    const doc = await t.prisma.document.findUniqueOrThrow({ where: { id } });
    const path = `/school-docs/${doc.storageKey}`;
    const good = s3.objects.get(path)!;
    s3.objects.set(path, Buffer.from('tampered'));
    expect((await download(id)).status).toBe(500);
    s3.objects.set(path, good);
    expect((await admin.delete(`/documents/${id}`)).status).toBe(204);
    expect(s3.objects.has(path)).toBe(false);
  });

  it('says so when the bucket is down', async () => {
    s3.server.closeAllConnections();
    await new Promise<void>((r) => s3.server.close(() => r()));
    const res = await upload(pdf('while storage is down'));
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/Cloud storage could not be reached/);
    await new Promise<void>((r) => s3.server.listen(Number(new URL(s3.endpoint).port), '127.0.0.1', r));
  });

  it('refuses uploads while the scanner is unreachable (fails closed)', async () => {
    const before = s3.objects.size;
    await new Promise<void>((r) => clamd.server.close(() => r()));
    const res = await upload(pdf('while the scanner is down'), 'Unscanned');
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/virus scanner could not check this file/);
    expect(s3.objects.size).toBe(before);
    expect(await t.prisma.document.count({ where: { organizationId: org.organizationId, title: 'Unscanned' } })).toBe(0);
    await new Promise<void>((r) => clamd.server.listen(clamd.port, '127.0.0.1', r));
  });
});
