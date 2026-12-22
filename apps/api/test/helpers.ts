import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { CSRF_COOKIE, CSRF_HEADER, type SystemRoleKey } from '@school/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { loadEnv } from '../src/config/env.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/modules/auth/crypto.js';
import { MailService } from '../src/modules/auth/mail.service.js';
import { provisionOrganization } from '../src/modules/organizations/provisioning.js';

export const PASSWORD = 'Test-Password-2026';

export interface TestApp {
  app: INestApplication;
  prisma: PrismaClient;
  mail: MailService;
  close(): Promise<void>;
}

export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app, loadEnv());
  await app.init();
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env['DATABASE_URL']! }),
  });
  return {
    app,
    prisma,
    mail: app.get(MailService),
    async close() {
      await prisma.$disconnect();
      await app.close();
    },
  };
}

let counter = 0;
export const unique = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export interface OrgFixture {
  organizationId: string;
  campuses: { a: string; b: string };
  roles: Record<Exclude<SystemRoleKey, 'super_admin'>, string>;
}

/** Create an isolated organization with two campuses and the managed system roles. */
export async function createOrganization(
  prisma: PrismaClient,
  name = unique('Org'),
): Promise<OrgFixture> {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: { name, slug: unique('org').toLowerCase() },
      select: { id: true },
    });
    const roles = await provisionOrganization(tx, org.id);
    const a = await tx.campus.create({
      data: { organizationId: org.id, name: 'Campus A', code: 'A' },
      select: { id: true },
    });
    const b = await tx.campus.create({
      data: { organizationId: org.id, name: 'Campus B', code: 'B' },
      select: { id: true },
    });
    return { organizationId: org.id, campuses: { a: a.id, b: b.id }, roles };
  });
}

let cachedHash: string | undefined;

/** Create an active user holding the given role assignments. */
export async function createUser(
  prisma: PrismaClient,
  org: OrgFixture,
  /** `role` is a system role key or a custom role id. */
  assignments: { role: string; campusId: string | null; expiresAt?: Date }[],
  extra: { status?: 'ACTIVE' | 'INVITED' | 'SUSPENDED' } = {},
): Promise<{ id: string; email: string }> {
  cachedHash ??= await hashPassword(PASSWORD);
  const email = `${unique('user').toLowerCase()}@test.local`;
  const user = await prisma.user.create({
    data: {
      organizationId: org.organizationId,
      email,
      firstName: 'Test',
      lastName: 'User',
      status: extra.status ?? 'ACTIVE',
      passwordHash: cachedHash,
    },
    select: { id: true, email: true },
  });
  for (const a of assignments) {
    const roleId = (org.roles as Record<string, string>)[a.role] ?? a.role;
    await prisma.userRole.create({
      data: {
        userId: user.id,
        roleId,
        organizationId: org.organizationId,
        campusId: a.campusId,
        expiresAt: a.expiresAt,
      },
    });
  }
  return user;
}

/** Supertest agent with a session cookie and CSRF header handling. */
export class Client {
  private csrf = '';
  readonly agent: ReturnType<typeof request.agent>;

  constructor(app: INestApplication) {
    this.agent = request.agent(app.getHttpServer());
  }

  async login(email: string, password = PASSWORD, code?: string) {
    const res = await this.agent.post('/api/v1/auth/login').send({ email, password, code });
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const csrf = cookies.find((c) => c.startsWith(`${CSRF_COOKIE}=`));
    if (csrf) this.csrf = decodeURIComponent(csrf.split(';')[0]!.split('=')[1]!);
    return res;
  }

  get(path: string, campus?: string) {
    const r = this.agent.get(`/api/v1${path}`);
    return campus ? r.set('x-campus-id', campus) : r;
  }
  post(path: string, body: object = {}, campus?: string) {
    const r = this.agent.post(`/api/v1${path}`).set(CSRF_HEADER, this.csrf).send(body);
    return campus ? r.set('x-campus-id', campus) : r;
  }
  patch(path: string, body: object = {}, campus?: string) {
    const r = this.agent.patch(`/api/v1${path}`).set(CSRF_HEADER, this.csrf).send(body);
    return campus ? r.set('x-campus-id', campus) : r;
  }
  put(path: string, body: object = {}, campus?: string) {
    const r = this.agent.put(`/api/v1${path}`).set(CSRF_HEADER, this.csrf).send(body);
    return campus ? r.set('x-campus-id', campus) : r;
  }
  /** multipart/form-data with one file in `file`. */
  upload(path: string, fields: Record<string, string>, data: Buffer, filename: string) {
    return this.agent.post(`/api/v1${path}`).set(CSRF_HEADER, this.csrf).field(fields).attach('file', data, { filename });
  }
  delete(path: string, campus?: string) {
    const r = this.agent.delete(`/api/v1${path}`).set(CSRF_HEADER, this.csrf);
    return campus ? r.set('x-campus-id', campus) : r;
  }
}

export async function loginAs(app: INestApplication, email: string): Promise<Client> {
  const client = new Client(app);
  const res = await client.login(email);
  if (res.status !== 200)
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return client;
}

/** Extract the token from the last email sent to `to` (log transport). */
export function tokenFromMail(mail: MailService, to: string): string {
  const message = [...mail.outbox].reverse().find((m) => m.to === to);
  if (!message) throw new Error(`No email sent to ${to}`);
  const match = /token=([A-Za-z0-9_-]+)/.exec(message.text);
  if (!match) throw new Error('No token in email');
  return match[1]!;
}
