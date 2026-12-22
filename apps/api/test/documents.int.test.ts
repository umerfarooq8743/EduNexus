import { readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDateOnly } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client; // organization administrator
let hr: Client;
let teacher: Client; // section-limited
let reception: Client;
let other: Client; // campus B
const ids = {} as Record<'student' | 'employee' | 'campusDoc' | 'studentDoc' | 'medicalDoc' | 'employeeDoc', string>;
const pdf = Buffer.from('%PDF-1.7\nhello\n%%EOF');
const dir = () => join(process.env.DOCUMENTS_DIR ?? '.data/documents', org.organizationId);

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const as = async (role: string, campusId: string | null) => loginAs(t.app, (await createUser(t.prisma, org, [{ role, campusId }])).email);
  admin = await as('organization_admin', null);
  hr = await as('hr_manager', org.campuses.a);
  teacher = await as('teacher', org.campuses.a);
  reception = await as('admission_officer', org.campuses.a);
  other = await as('campus_administrator', org.campuses.b);
  const base = { organizationId: org.organizationId, campusId: org.campuses.a };
  ids.student = (await t.prisma.student.create({ data: { ...base, admissionNumber: 'D-1', firstName: 'Ali', lastName: 'Baig', gender: 'MALE', dateOfBirth: toDateOnly('2014-01-01'), admissionDate: toDateOnly('2026-01-01') } })).id;
  ids.employee = (await t.prisma.employee.create({ data: { ...base, employeeNumber: 'E-1', firstName: 'Ayesha', lastName: 'Khan', gender: 'FEMALE', joinDate: toDateOnly('2024-01-01') } })).id;
});
afterAll(async () => {
  await rm(dir(), { recursive: true, force: true });
  await t.close();
});

const upload = (client: Client, fields: Record<string, string>, data = pdf, name = 'file.pdf') => client.upload('/documents', { title: 'Paper', category: 'OTHER', ...fields }, data, name);
const seen = async (client: Client) => ((await client.get('/documents?pageSize=100')).body.items as { id: string }[]).map((d) => d.id).sort();

describe('documents', () => {
  it('stores files whose content matches an allowed type', async () => {
    const campusId = org.campuses.a;
    expect((await upload(teacher, { campusId })).status).toBe(403);
    expect((await upload(other, { campusId })).status).toBe(404);
    expect((await upload(admin, { campusId }, Buffer.from('<script>alert(1)</script>'), 'notice.pdf')).status).toBe(400);
    expect((await upload(admin, { campusId }, Buffer.from('<html></html>'), 'notice.html')).status).toBe(400);
    expect((await upload(admin, { campusId, studentId: ids.student })).status).toBe(400);
    expect((await upload(admin, { campusId }, Buffer.concat([pdf, Buffer.alloc(10 * 1024 * 1024)]))).status).toBe(413);
    expect(await readdir(dir()).catch(() => [])).toHaveLength(0);
    const ok = await upload(admin, { campusId, category: 'POLICY' }, pdf, '../../etc/نوٹس.pdf');
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ fileName: 'نوٹس.pdf', mimeType: 'application/pdf', size: pdf.length });
    expect(JSON.stringify(ok.body)).not.toMatch(/storageKey|sha256/);
    ids.campusDoc = ok.body.id;
    ids.studentDoc = (await upload(reception, { studentId: ids.student, category: 'IDENTITY' })).body.id;
    ids.employeeDoc = (await upload(hr, { employeeId: ids.employee, category: 'CONTRACT' })).body.id;
  });

  it('keeps medical and staff documents to those entitled to them', async () => {
    expect((await upload(hr, { employeeId: ids.employee, category: 'MEDICAL' })).status).toBe(400);
    expect((await upload(reception, { employeeId: ids.employee, category: 'CONTRACT' })).status).toBe(403);
    ids.medicalDoc = (await upload(admin, { studentId: ids.student, category: 'MEDICAL' })).body.id;
    expect(await seen(admin)).toEqual([ids.campusDoc, ids.studentDoc, ids.medicalDoc, ids.employeeDoc].sort());
    expect(await seen(teacher)).toEqual([ids.campusDoc]);
    expect(await seen(other)).toEqual([]);
    const receptionSees = await seen(reception);
    expect(receptionSees).toContain(ids.studentDoc);
    expect(receptionSees).not.toContain(ids.employeeDoc);
    expect((await reception.post(`/documents/${ids.employeeDoc}/download`)).status).toBe(404);
    const hrSees = await seen(hr);
    expect(hrSees).toContain(ids.employeeDoc);
    expect(hrSees).not.toContain(ids.medicalDoc);
  });

  it('downloads as an attachment and records it', async () => {
    const res = await admin
      .post(`/documents/${ids.campusDoc}/download`)
      .buffer(true)
      .parse((r, done) => {
        const parts: Buffer[] = [];
        r.on('data', (c: Buffer) => parts.push(Buffer.from(c)));
        r.on('end', () => done(null, Buffer.concat(parts)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename=/);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect((res.body as Buffer).equals(pdf)).toBe(true);
    expect((await other.post(`/documents/${ids.campusDoc}/download`)).status).toBe(404);
    expect(await t.prisma.auditLog.count({ where: { organizationId: org.organizationId, module: 'documents', action: 'EXPORT' } })).toBe(1);
  });

  it('reports a damaged file instead of sending it, and deletes the file with the record', async () => {
    const { storageKey } = await t.prisma.document.findUniqueOrThrow({ where: { id: ids.studentDoc } });
    await writeFile(join(dir(), storageKey.split('/')[1]!), 'tampered');
    expect((await admin.post(`/documents/${ids.studentDoc}/download`)).status).toBe(500);
    expect((await reception.delete(`/documents/${ids.studentDoc}`)).status).toBe(403);
    expect((await admin.delete(`/documents/${ids.studentDoc}`)).status).toBe(204);
    expect(await readdir(dir())).toHaveLength(3);
    expect(await seen(reception)).not.toContain(ids.studentDoc);
  });
});
