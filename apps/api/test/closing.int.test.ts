import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let head: Client; // finance manager for the whole organization
let manager: Client; // finance manager, campus A only
let accountant: Client;
const last = Number(todayIso().slice(0, 4)) - 1;
const yearEnd = `${last}-12-31`;
const acc: Record<string, string> = {};
let closingId = '';

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const as = async (role: string, campusId: string | null) => loginAs(t.app, (await createUser(t.prisma, org, [{ role, campusId }])).email);
  head = await as('finance_manager', null);
  manager = await as('finance_manager', org.campuses.a);
  accountant = await as('accountant', org.campuses.a);
  for (const a of (await head.get('/finance/accounts')).body.items) if (a.systemKey) acc[a.systemKey] = a.id;
});
afterAll(() => t.close());

const journal = (campusId: string, entryDate: string, debit: string, credit: string, amount: number) =>
  head.post('/finance/journals', { campusId, entryDate, memo: 'Test entry', lines: [{ accountId: acc[debit], debit: amount, credit: 0 }, { accountId: acc[credit], debit: 0, credit: amount }] });
const profit = async (from: string, to: string) => (await head.get(`/finance/income-statement?from=${from}&to=${to}`)).body.net;
const sheet = async (asOf: string) => (await head.get(`/finance/balance-sheet?asOf=${asOf}`)).body;

describe('closing the books', () => {
  it('moves each campus’s surplus to equity and keeps the year’s report readable', async () => {
    expect((await journal(org.campuses.a, `${last}-06-10`, 'CASH', 'FEE_INCOME', 1000.1)).status).toBe(201);
    expect((await journal(org.campuses.b, `${last}-07-10`, 'CASH', 'FEE_INCOME', 200)).status).toBe(201);
    expect((await journal(org.campuses.b, `${last}-08-10`, 'FEE_INCOME', 'CASH', 500)).status).toBe(201);
    expect((await manager.post('/finance/closings', { throughDate: yearEnd })).status).toBe(403);
    expect((await accountant.post('/finance/closings', { throughDate: yearEnd })).status).toBe(403);
    expect((await head.post('/finance/closings', { throughDate: todayIso() })).status).toBe(400);
    expect((await manager.get('/finance/closings')).body).toMatchObject({ canClose: false, closedThrough: null });

    const preview = await head.get(`/finance/closings/preview?throughDate=${yearEnd}`);
    expect(preview.body).toMatchObject({ net: 700.1, campuses: [{ campus: 'Campus A', net: 1000.1 }, { campus: 'Campus B', net: -300 }] });
    // Two people at once: the books close once.
    const both = await Promise.all([1, 2].map(() => head.post('/finance/closings', { throughDate: yearEnd })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    closingId = both.find((r) => r.status === 201)!.body.id;

    expect(await profit(`${last}-01-01`, yearEnd)).toBe(700.1);
    const bs = await sheet(yearEnd);
    expect(bs).toMatchObject({ accumulatedSurplus: 0, balanced: true, equity: { total: 700.1 } });
    expect((await head.get(`/finance/trial-balance?asOf=${yearEnd}`)).body.balanced).toBe(true);
  });

  it('refuses postings in the closed period and accepts later ones', async () => {
    const refused = await journal(org.campuses.a, yearEnd, 'CASH', 'FEE_INCOME', 5);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('closed through');
    expect((await journal(org.campuses.a, `${last + 1}-01-01`, 'CASH', 'FEE_INCOME', 40)).status).toBe(201);
    expect((await head.post('/finance/closings', { throughDate: `${last}-06-30` })).status).toBe(409);
    expect((await sheet(todayIso())).accumulatedSurplus).toBe(40);
  });

  it('never lets a posting slip in while the books are being closed', async () => {
    await head.post(`/finance/closings/${closingId}/reopen`, { reason: 'Late correction needed' });
    const race = await Promise.all([...Array.from({ length: 6 }, () => journal(org.campuses.a, yearEnd, 'CASH', 'FEE_INCOME', 1)), head.post('/finance/closings', { throughDate: yearEnd })]);
    const close = race.at(-1)!;
    expect(close.status).toBe(201);
    const posted = race.slice(0, 6).filter((r) => r.status === 201).length;
    expect(race.slice(0, 6).every((r) => r.status === 201 || r.status === 409)).toBe(true);
    // Whatever was posted before closing is in the closing; nothing is left over.
    expect(close.body.netSurplus).toBeCloseTo(700.1 + posted, 2);
    expect((await sheet(yearEnd)).accumulatedSurplus).toBe(0);
    closingId = close.body.id;
  });

  it('reopens the latest closing with a reason, and reports stay right', async () => {
    const before = await profit(`${last}-01-01`, yearEnd);
    expect((await manager.post(`/finance/closings/${closingId}/reopen`, { reason: 'I want to change it' })).status).toBe(403);
    expect((await head.post(`/finance/closings/${closingId}/reopen`, { reason: '' })).status).toBe(400);
    expect((await head.post(`/finance/closings/${closingId}/reopen`, { reason: 'Bill was missing' })).status).toBe(201);
    expect((await head.post(`/finance/closings/${closingId}/reopen`, { reason: 'Bill was missing' })).status).toBe(409);
    expect(await profit(`${last}-01-01`, yearEnd)).toBe(before);
    expect(await sheet(yearEnd)).toMatchObject({ accumulatedSurplus: before, equity: { total: 0 }, balanced: true });
    expect((await journal(org.campuses.a, yearEnd, 'CASH', 'FEE_INCOME', 5)).status).toBe(201);
    expect((await head.get('/finance/closings')).body).toMatchObject({ canClose: true, closedThrough: null, items: [{ reopenReason: 'Bill was missing' }, {}] });
  });
});
