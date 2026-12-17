import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client; // organization admin: workflows:*
let teacher: Client; // campus A
let principal: Client; // campus A
let principalB: Client; // campus B
let finance: Client; // finance manager, campus A
let accountant: Client; // campus A, not a requester
let workflowId = '';
const req = {} as Record<'small' | 'big' | 'own' | 'old' | 'cancel', string>;

interface Row {
  id: string;
  number: string;
  status: string;
  step: number | null;
  stepCount: number;
  waitingFor: { step: string; role: string } | null;
}

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const A = org.campuses.a;
  const p = t.prisma;
  admin = await loginAs(t.app, (await createUser(p, org, [{ role: 'organization_admin', campusId: null }])).email);
  teacher = await loginAs(t.app, (await createUser(p, org, [{ role: 'teacher', campusId: A }])).email);
  principal = await loginAs(t.app, (await createUser(p, org, [{ role: 'principal', campusId: A }])).email);
  principalB = await loginAs(t.app, (await createUser(p, org, [{ role: 'principal', campusId: org.campuses.b }])).email);
  finance = await loginAs(t.app, (await createUser(p, org, [{ role: 'finance_manager', campusId: A }])).email);
  accountant = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: A }])).email);
});
afterAll(() => t.close());

const rows = async (c: Client, box: string, extra = '') => {
  const res = await c.get(`/approvals?box=${box}${extra}`);
  expect(res.status).toBe(200);
  return res.body.items as Row[];
};

describe('workflow builder', () => {
  it('creates a versioned request type with role-based, amount-conditioned steps', async () => {
    const body = {
      name: 'Purchase request',
      description: 'Buying equipment or services',
      usesAmount: true,
      requesterRoleIds: [org.roles.teacher, org.roles.principal],
      steps: [
        { name: 'Principal review', roleId: org.roles.principal },
        { name: 'Finance approval', roleId: org.roles.finance_manager, minAmount: 50_000 },
      ],
    };
    expect((await teacher.post('/workflows', body)).status).toBe(403);
    expect((await admin.post('/workflows', { ...body, usesAmount: false })).status).toBe(400);
    expect((await admin.post('/workflows', { ...body, steps: [{ name: 'X', roleId: '01900000-0000-7000-8000-000000000000' }] })).status).toBe(400);
    expect((await admin.post('/workflows', { ...body, steps: [] })).status).toBe(400);
    const res = await admin.post('/workflows', body);
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(1);
    workflowId = res.body.id;
    expect((await admin.post('/workflows', { ...body, name: 'purchase REQUEST' })).status).toBe(409);

    const list = await admin.get('/workflows');
    expect(list.body.items[0]).toMatchObject({ name: 'Purchase request', version: 1, isActive: true });
    expect(list.body.items[0].steps.map((s: { roleName: string }) => s.roleName)).toEqual(['Principal', 'Finance Manager']);
    expect((await principal.get('/workflows')).status).toBe(403);
  });
});

describe('approval requests', () => {
  it('lets only the configured roles submit, for their own campuses', async () => {
    const types = await teacher.get('/approvals/types');
    expect(types.status).toBe(200);
    expect(types.body).toHaveLength(1);
    expect(types.body[0]).toMatchObject({ name: 'Purchase request', usesAmount: true, campusIds: [org.campuses.a] });
    expect((await accountant.get('/approvals/types')).body).toEqual([]);

    const base = { definitionId: workflowId, campusId: org.campuses.a, title: 'Projector for Grade 5', details: 'The old one is broken.' };
    expect((await accountant.post('/approvals', { ...base, amount: 100 })).status).toBe(403);
    expect((await teacher.post('/approvals', { ...base, campusId: org.campuses.b, amount: 100 })).status).toBe(403);
    expect((await teacher.post('/approvals', base)).status).toBe(400); // amount required

    const small = await teacher.post('/approvals', { ...base, amount: 10_000 });
    expect(small.status).toBe(201);
    expect(small.body.number).toMatch(/^AR-\d{4}-0001$/);
    expect(small.body.steps).toBe(1); // finance step only applies from 50,000
    req.small = small.body.id;
    const big = await teacher.post('/approvals', { ...base, title: 'Science lab benches', amount: 60_000 });
    expect(big.body.steps).toBe(2);
    req.big = big.body.id;
    req.own = (await principal.post('/approvals', { ...base, title: 'Principal’s own request', amount: 500 })).body.id;
  });

  it('routes each step to the holders of its role at that campus, never the requester', async () => {
    const inbox = await rows(principal, 'inbox');
    expect(inbox.map((r) => r.id).sort()).toEqual([req.small, req.big].sort());
    expect(inbox[0]!.waitingFor).toEqual({ step: 'Principal review', role: 'Principal' });
    expect(await rows(principalB, 'inbox')).toEqual([]);
    expect(await rows(finance, 'inbox')).toEqual([]); // not their step yet
    expect((await principalB.get(`/approvals/${req.small}`)).status).toBe(404);
    expect((await teacher.post(`/approvals/${req.small}/approve`, {})).status).toBe(403);

    const own = await principal.get(`/approvals/${req.own}`);
    expect(own.body).toMatchObject({ canApprove: false, canCancel: true });
    expect((await principal.post(`/approvals/${req.own}/approve`, {})).status).toBe(403);

    const detail = await principal.get(`/approvals/${req.small}`);
    expect(detail.body).toMatchObject({ canApprove: true, canReject: true, canCancel: false, amount: 10000, version: 1 });
  });

  it('approves step by step and finishes the request', async () => {
    const res = await principal.post(`/approvals/${req.small}/approve`, { note: 'Fine.' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('APPROVED');
    expect((await principal.post(`/approvals/${req.small}/approve`, {})).status).toBe(409);

    const first = await principal.post(`/approvals/${req.big}/approve`, {});
    expect(first.body).toMatchObject({ status: 'PENDING', step: 2 });
    expect((await rows(finance, 'inbox')).map((r) => r.id)).toEqual([req.big]);
    expect((await finance.post(`/approvals/${req.big}/reject`, {})).status).toBe(400); // reason required
    const rejected = await finance.post(`/approvals/${req.big}/reject`, { note: 'Over this term’s budget.' });
    expect(rejected.body.status).toBe('REJECTED');

    const detail = await teacher.get(`/approvals/${req.big}`);
    expect(detail.body.status).toBe('REJECTED');
    expect(detail.body.steps.map((s: { state: string }) => s.state)).toEqual(['APPROVED', 'REJECTED']);
    expect(detail.body.history.map((h: { action: string }) => h.action)).toEqual(['SUBMITTED', 'APPROVED', 'REJECTED']);
    expect(detail.body.history[2].note).toBe('Over this term’s budget.');
  });

  it('keeps in-flight requests on their version when the chain changes', async () => {
    req.old = (await teacher.post('/approvals', { definitionId: workflowId, campusId: org.campuses.a, title: 'Chairs', amount: 1_000 })).body.id;
    const res = await admin.patch(`/workflows/${workflowId}`, {
      steps: [
        { name: 'Finance check', roleId: org.roles.finance_manager },
        { name: 'Principal review', roleId: org.roles.principal },
      ],
    });
    expect(res.body.version).toBe(2);
    const same = await admin.patch(`/workflows/${workflowId}`, { description: 'Equipment and services' });
    expect(same.body.version).toBe(2); // no chain change → no new version

    const old = await teacher.get(`/approvals/${req.old}`);
    expect(old.body).toMatchObject({ version: 1, waitingFor: { step: 'Principal review', role: 'Principal' } });
    const fresh = await teacher.post('/approvals', { definitionId: workflowId, campusId: org.campuses.a, title: 'Desks', amount: 1_000 });
    const detail = await teacher.get(`/approvals/${fresh.body.id}`);
    expect(detail.body).toMatchObject({ version: 2, waitingFor: { step: 'Finance check', role: 'Finance Manager' } });
    req.cancel = fresh.body.id;

    const def = await admin.get(`/workflows/${workflowId}`);
    expect(def.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
  });

  it('lets the requester cancel, and lists requests by box', async () => {
    expect((await principal.post(`/approvals/${req.cancel}/cancel`, {})).status).toBe(403); // only the requester may cancel
    const cancelled = await teacher.post(`/approvals/${req.cancel}/cancel`, { note: 'Bought elsewhere' });
    expect(cancelled.body.status).toBe('CANCELLED');
    expect((await finance.post(`/approvals/${req.cancel}/approve`, {})).status).toBe(409);

    const mine = await rows(teacher, 'mine');
    expect(mine).toHaveLength(4);
    expect((await rows(teacher, 'mine', '&status=PENDING')).map((r) => r.id)).toEqual([req.old]);
    expect((await teacher.get('/approvals?box=all')).status).toBe(403);
    const all = await rows(principal, 'all');
    expect(all).toHaveLength(5);
    expect(await rows(principalB, 'all')).toEqual([]);
  });

  it('enforces the history and decisions in the database', async () => {
    await expect(t.prisma.approvalRequest.update({ where: { id: req.small }, data: { title: 'Changed' } })).rejects.toThrow(/decided approval request/);
    await expect(t.prisma.approvalRequest.update({ where: { id: req.old }, data: { amount: 5 } })).rejects.toThrow(/fixed once submitted/);
    await expect(t.prisma.approvalRequest.delete({ where: { id: req.old } })).rejects.toThrow(/cannot be deleted/);
    const action = await t.prisma.approvalAction.findFirstOrThrow({ where: { requestId: req.small } });
    await expect(t.prisma.approvalAction.update({ where: { id: action.id }, data: { note: 'x' } })).rejects.toThrow(/cannot be changed/);
    const version = await t.prisma.workflowVersion.findFirstOrThrow({ where: { definitionId: workflowId } });
    await expect(t.prisma.workflowVersion.delete({ where: { id: version.id } })).rejects.toThrow(/cannot be changed or deleted/);

    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, module: { in: ['workflows', 'approvals'] } }, select: { action: true } });
    const actions = new Set(audit.map((a) => a.action));
    for (const a of ['CREATE', 'UPDATE', 'SUBMIT', 'APPROVE', 'REJECT', 'CANCEL']) expect(actions.has(a as never)).toBe(true);
  });

  it('stops new requests when a workflow is deactivated', async () => {
    expect((await admin.patch(`/workflows/${workflowId}`, { isActive: false })).status).toBe(200);
    expect((await teacher.get('/approvals/types')).body).toEqual([]);
    expect((await teacher.post('/approvals', { definitionId: workflowId, campusId: org.campuses.a, title: 'More', amount: 1 })).status).toBe(404);
    // Pending requests can still be decided.
    expect((await principal.post(`/approvals/${req.old}/approve`, {})).body.status).toBe('APPROVED');
  });
});
