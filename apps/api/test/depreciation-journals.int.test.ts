import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let store: Client; // inventory manager: sees assets, cannot post to the books
let accountant: Client; // campus A: posts, cannot reverse
let accountantB: Client; // campus B
let head: Client; // finance manager for the whole organization: posts, reverses, closes
let managerB: Client; // finance manager for campus B only
// Last year, so every month used here has ended.
const Y = Number(todayIso().slice(0, 4)) - 1;
const ids = {} as Record<'laptop' | 'projector' | 'van' | 'chair' | 'bus' | 'marchRun', string>;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const as = async (role: string, campusId: string | null) => loginAs(t.app, (await createUser(t.prisma, org, [{ role, campusId }])).email);
  store = await as('inventory_manager', org.campuses.a);
  const storeB = await as('inventory_manager', org.campuses.b);
  accountant = await as('accountant', org.campuses.a);
  accountantB = await as('accountant', org.campuses.b);
  head = await as('finance_manager', null);
  managerB = await as('finance_manager', org.campuses.b);
  const asset = async (client: Client, body: object) => {
    const r = await client.post('/inventory/assets', body);
    expect(r.status).toBe(201);
    return r.body.id as string;
  };
  const a = org.campuses.a;
  // 120,000 less 12,000 salvage over 36 months: 3,000 a month from 15 Jan.
  ids.laptop = await asset(store, { campusId: a, name: 'Laptop', tag: 'DJ-LAP', cost: 120000, salvageValue: 12000, usefulLifeMonths: 36, purchasedOn: `${Y}-01-15` });
  // 10,000 less 9,000 salvage over 12 months from 10 Mar last-but-one year: reaches the salvage floor on 10 Mar.
  ids.projector = await asset(store, { campusId: a, name: 'Projector', tag: 'DJ-PRJ', cost: 10000, salvageValue: 9000, usefulLifeMonths: 12, purchasedOn: `${Y - 1}-03-10` });
  // 60,000 over 60 months (1,000 a month) from 25 Jun, disposed of on 20 Mar before March's month completed.
  ids.van = await asset(store, { campusId: a, name: 'Van', tag: 'DJ-VAN', cost: 60000, usefulLifeMonths: 60, purchasedOn: `${Y - 1}-06-25` });
  const disposed = await store.put(`/inventory/assets/${ids.van}`, { name: 'Van', cost: 60000, usefulLifeMonths: 60, purchasedOn: `${Y - 1}-06-25`, status: 'DISPOSED', disposedOn: `${Y}-03-20` });
  expect(disposed.status).toBe(200);
  // No useful life: never depreciated.
  ids.chair = await asset(store, { campusId: a, name: 'Chair', tag: 'DJ-CHR', cost: 500, purchasedOn: `${Y - 1}-01-01` });
  // Campus B: 24,000 over 24 months from 1 Dec, 1,000 a month.
  ids.bus = await asset(storeB, { campusId: org.campuses.b, name: 'Bus', tag: 'DJ-BUS', cost: 24000, usefulLifeMonths: 24, purchasedOn: `${Y - 1}-12-01` });
});
afterAll(() => t.close());

const month = (m: number) => `${Y}-${String(m).padStart(2, '0')}`;
const monthEnd = (m: number) => new Date(Date.UTC(Y, m, 0)).toISOString().slice(0, 10);
const balances = async (asOf: string, campusId = org.campuses.a) => {
  const tb = (await head.get(`/finance/trial-balance?asOf=${asOf}&campusId=${campusId}`)).body;
  const row = (key: string) => tb.rows.find((r: { account: { code: string } }) => r.account.code === key);
  return { tb, expense: row('5200'), accumulated: row('1590') };
};

describe('posting depreciation to the books', () => {
  it('needs accounting rights and stays in the caller’s campuses', async () => {
    const body = { campusId: org.campuses.a, month: month(3) };
    expect((await store.post('/inventory/assets/depreciation/runs/preview', body)).status).toBe(403);
    expect((await store.post('/inventory/assets/depreciation/runs', body)).status).toBe(403);
    expect((await store.get('/inventory/assets/depreciation/runs')).status).toBe(403);
    expect((await accountantB.post('/inventory/assets/depreciation/runs/preview', body)).status).toBe(404);
    expect((await accountantB.post('/inventory/assets/depreciation/runs', body)).status).toBe(404);
    expect((await accountant.post('/inventory/assets/depreciation/runs', { ...body, month: '2026-13' })).status).toBe(400);
    // A month that has not ended yet.
    expect((await accountant.post('/inventory/assets/depreciation/runs', { ...body, month: todayIso().slice(0, 7) })).status).toBe(400);
  });

  it('previews the month per asset, leaving out assets with nothing to charge', async () => {
    const r = await accountant.post('/inventory/assets/depreciation/runs/preview', { campusId: org.campuses.a, month: month(3) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ month: month(3), from: `${month(3)}-01`, to: monthEnd(3), total: 3083.33, withoutLife: 1 });
    expect(r.body.campuses).toHaveLength(1);
    // Laptop: 3,000. Projector: the last month to its salvage floor, 1,000 − 916.67 = 83.33. Van: disposed before the month completed.
    expect(r.body.campuses[0].rows).toEqual([
      { asset: { id: ids.laptop, tag: 'DJ-LAP', name: 'Laptop' }, amount: 3000 },
      { asset: { id: ids.projector, tag: 'DJ-PRJ', name: 'Projector' }, amount: 83.33 },
    ]);
    expect(r.body.campuses[0].posted).toBeNull();
    expect(await t.prisma.assetDepreciationRun.count({ where: { organizationId: org.organizationId } })).toBe(0);
  });

  it('posts one balanced journal and records each asset’s charge', async () => {
    const r = await accountant.post('/inventory/assets/depreciation/runs', { campusId: org.campuses.a, month: month(3) });
    expect(r.status).toBe(201);
    expect(r.body.skipped).toEqual([]);
    expect(r.body.runs).toHaveLength(1);
    const run = r.body.runs[0];
    expect(run).toMatchObject({ month: month(3), total: 3083.33, status: 'POSTED', assetCount: 2, campus: { name: 'Campus A' }, journal: { entryDate: monthEnd(3) } });
    ids.marchRun = run.id;
    const journal = (await head.get(`/finance/journals/${run.journal.id}`)).body;
    expect(journal).toMatchObject({ source: 'ASSET_DEPRECIATION', sourceId: run.id, campusId: org.campuses.a });
    expect(journal.lines.map((l: { account: { code: string; type: string }; debit: number; credit: number }) => [l.account.code, l.account.type, l.debit, l.credit])).toEqual([
      ['5200', 'EXPENSE', 3083.33, 0],
      ['1590', 'ASSET', 0, 3083.33],
    ]);
    const lines = await t.prisma.assetDepreciationLine.findMany({ where: { runId: run.id }, orderBy: { amount: 'desc' } });
    expect(lines.map((l) => [l.assetId, l.amount.toNumber()])).toEqual([
      [ids.laptop, 3000],
      [ids.projector, 83.33],
    ]);
    // The system accounts are in the chart of accounts.
    const accounts = (await head.get('/finance/accounts')).body.items;
    expect(accounts.find((a: { systemKey: string }) => a.systemKey === 'DEPRECIATION_EXPENSE')).toMatchObject({ code: '5200', type: 'EXPENSE', isSystem: true });
    expect(accounts.find((a: { systemKey: string }) => a.systemKey === 'ACCUMULATED_DEPRECIATION')).toMatchObject({ code: '1590', type: 'ASSET', isSystem: true });
  });

  it('refuses the same month twice', async () => {
    const again = await accountant.post('/inventory/assets/depreciation/runs', { campusId: org.campuses.a, month: month(3) });
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/already posted/);
    const preview = await accountant.post('/inventory/assets/depreciation/runs/preview', { campusId: org.campuses.a, month: month(3) });
    expect(preview.body).toMatchObject({ total: 0, campuses: [{ posted: { id: ids.marchRun } }] });
    // Two at once for another month: one journal only.
    const race = await Promise.all([1, 2].map(() => accountant.post('/inventory/assets/depreciation/runs', { campusId: org.campuses.a, month: month(2) })));
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    // February: laptop 3,000; projector 916.67 − 833.33 = 83.34; van 1,000 (its eighth month completed on 25 Feb).
    expect(race.find((r) => r.status === 201)!.body.runs[0]).toMatchObject({ total: 4083.34, assetCount: 3 });
  });

  it('shows the postings in the trial balance', async () => {
    const { tb, expense, accumulated } = await balances(monthEnd(3));
    expect(tb.balanced).toBe(true);
    expect(expense).toMatchObject({ debit: 7166.67, credit: 0 });
    expect(accumulated).toMatchObject({ debit: 0, credit: 7166.67 });
    // February alone.
    expect((await balances(monthEnd(2))).expense.debit).toBe(4083.34);
  });

  it('posts every campus in scope, skipping those already posted', async () => {
    const r = await head.post('/inventory/assets/depreciation/runs', { month: month(3) });
    expect(r.status).toBe(201);
    expect(r.body.skipped).toEqual([{ id: org.campuses.a, name: 'Campus A' }]);
    expect(r.body.runs.map((x: { campus: { name: string }; total: number }) => [x.campus.name, x.total])).toEqual([['Campus B', 1000]]);
    expect((await head.post('/inventory/assets/depreciation/runs', { month: month(3) })).status).toBe(409);
    expect((await balances(monthEnd(3), org.campuses.b)).expense.debit).toBe(1000);
    // Campus B sees only its own runs.
    expect((await managerB.get('/inventory/assets/depreciation/runs')).body.items.map((x: { campus: { name: string } }) => x.campus.name)).toEqual(['Campus B']);
  });

  it('corrects by reversal only, after which the month can be posted again', async () => {
    const body = { entryDate: `${month(4)}-01`, reason: 'Projector salvage value was wrong' };
    expect((await accountant.post(`/inventory/assets/depreciation/runs/${ids.marchRun}/reverse`, body)).status).toBe(403);
    expect((await managerB.post(`/inventory/assets/depreciation/runs/${ids.marchRun}/reverse`, body)).status).toBe(404);
    expect((await head.post(`/inventory/assets/depreciation/runs/${ids.marchRun}/reverse`, { ...body, entryDate: `${month(3)}-30` })).status).toBe(400);
    // Automatic postings are not reversed as manual journals.
    const run = await t.prisma.assetDepreciationRun.findUniqueOrThrow({ where: { id: ids.marchRun } });
    expect((await head.post(`/finance/journals/${run.journalId}/reverse`, body)).status).toBe(409);
    const r = await head.post(`/inventory/assets/depreciation/runs/${ids.marchRun}/reverse`, body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'REVERSED', reverseReason: body.reason, reversalJournal: { entryDate: body.entryDate } });
    const reversal = (await head.get(`/finance/journals/${r.body.reversalJournal.id}`)).body;
    expect(reversal).toMatchObject({ source: 'ASSET_DEPRECIATION_REVERSAL', reversalOf: { id: run.journalId } });
    expect(reversal.lines.map((l: { account: { code: string }; debit: number; credit: number }) => [l.account.code, l.debit, l.credit])).toEqual([
      ['5200', 0, 3083.33],
      ['1590', 3083.33, 0],
    ]);
    expect((await head.post(`/inventory/assets/depreciation/runs/${ids.marchRun}/reverse`, body)).status).toBe(409);
    expect((await balances(`${month(4)}-01`)).expense.debit).toBe(4083.34);

    const again = await accountant.post('/inventory/assets/depreciation/runs', { campusId: org.campuses.a, month: month(3) });
    expect(again.status).toBe(201);
    expect(again.body.runs[0]).toMatchObject({ total: 3083.33, status: 'POSTED' });
    expect((await balances(`${month(4)}-01`)).expense.debit).toBe(7166.67);
    const list = (await accountant.get(`/inventory/assets/depreciation/runs?campusId=${org.campuses.a}`)).body;
    expect(list.items.map((x: { month: string; status: string }) => [x.month, x.status])).toEqual([
      [month(3), 'POSTED'],
      [month(3), 'REVERSED'],
      [month(2), 'POSTED'],
    ]);
    // April: only the laptop is left (projector at its salvage floor, van disposed of).
    const april = await accountant.post('/inventory/assets/depreciation/runs/preview', { campusId: org.campuses.a, month: month(4) });
    expect(april.body.campuses[0].rows.map((x: { asset: { tag: string }; amount: number }) => [x.asset.tag, x.amount])).toEqual([['DJ-LAP', 3000]]);
  });

  it('keeps runs and journals append-only', async () => {
    await expect(t.prisma.assetDepreciationLine.deleteMany({ where: { runId: ids.marchRun } })).rejects.toThrow(/append-only/);
    await expect(t.prisma.assetDepreciationLine.updateMany({ where: { runId: ids.marchRun }, data: { amount: 1 } })).rejects.toThrow(/append-only/);
    await expect(t.prisma.assetDepreciationRun.delete({ where: { id: ids.marchRun } })).rejects.toThrow(/append-only/);
    await expect(t.prisma.assetDepreciationRun.update({ where: { id: ids.marchRun }, data: { reverseReason: 'Changed' } })).rejects.toThrow(/append-only/);
    const run = await t.prisma.assetDepreciationRun.findUniqueOrThrow({ where: { id: ids.marchRun } });
    await expect(t.prisma.journalEntry.delete({ where: { id: run.journalId } })).rejects.toThrow(/immutable/);
  });

  it('refuses months in closed books', async () => {
    expect((await head.post('/finance/closings', { throughDate: monthEnd(1) })).status).toBe(201);
    const jan = { campusId: org.campuses.a, month: month(1) };
    expect((await accountant.post('/inventory/assets/depreciation/runs/preview', jan)).status).toBe(409);
    const r = await accountant.post('/inventory/assets/depreciation/runs', jan);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/closed through/);
    expect(await t.prisma.assetDepreciationRun.count({ where: { organizationId: org.organizationId, month: month(1) } })).toBe(0);
  });

  it('audits every posting and reversal', async () => {
    const logs = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, entityType: 'AssetDepreciationRun' }, select: { action: true, entityId: true } });
    expect(logs.filter((l) => l.action === 'CREATE')).toHaveLength(4); // March A, February A, March B, March A again
    expect(logs.filter((l) => l.action === 'REVERSE')).toEqual([{ action: 'REVERSE', entityId: ids.marchRun }]);
  });
});
