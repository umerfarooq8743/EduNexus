import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let store: Client;
let store2: Client; // second inventory manager: approves what the first one requests
let other: Client; // campus B
let teacher: Client;
let finance: Client;
const today = todayIso();
const ids = {} as Record<'supplier' | 'paper' | 'chalk' | 'order' | 'asset', string>;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const as = async (role: string, campusId: string) => loginAs(t.app, (await createUser(t.prisma, org, [{ role, campusId }])).email);
  store = await as('inventory_manager', org.campuses.a);
  store2 = await as('inventory_manager', org.campuses.a);
  other = await as('inventory_manager', org.campuses.b);
  teacher = await as('teacher', org.campuses.a);
  finance = await as('finance_manager', org.campuses.a);
});
afterAll(() => t.close());

const stock = async (id: string) => (await store.get('/inventory/items')).body.items.find((i: { id: string }) => i.id === id);

describe('inventory', () => {
  it('keeps stock items per campus with an opening count', async () => {
    const paper = { campusId: org.campuses.a, name: 'A4 paper', code: 'a4', unit: 'ream', reorderLevel: 5, openingQuantity: 6 };
    expect((await teacher.get('/inventory/items')).status).toBe(403);
    expect((await other.post('/inventory/items', paper)).status).toBe(404);
    const r = await store.post('/inventory/items', paper);
    expect(r.body).toMatchObject({ code: 'A4', quantity: 6 });
    ids.paper = r.body.id;
    expect((await store.post('/inventory/items', paper)).status).toBe(409);
    ids.chalk = (await store.post('/inventory/items', { campusId: org.campuses.a, name: 'Chalk', code: 'CH', unit: 'box' })).body.id;
  });

  it('issues, returns and corrects stock without going below zero', async () => {
    const move = (body: object) => store.post(`/inventory/items/${ids.paper}/movements`, body);
    // Two people issue 4 each from 6: only one can.
    const race = await Promise.all([move({ type: 'ISSUE', quantity: 4, note: 'Exam office' }), move({ type: 'ISSUE', quantity: 4, note: 'Admin' })]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await move({ type: 'RETURN', quantity: 1.5, note: 'Exam office' })).body.quantity).toBe(3.5);
    expect((await move({ type: 'ADJUST', counted: 3.5, note: 'Monthly count' })).status).toBe(400);
    expect((await move({ type: 'ADJUST', counted: 3, note: 'Water damage' })).body.quantity).toBe(3);
    const history = (await store.get(`/inventory/items/${ids.paper}/movements`)).body.items;
    expect(history.map((m: { quantity: number; balanceAfter: number }) => [m.quantity, m.balanceAfter])).toEqual([[-0.5, 3], [1.5, 3.5], [-4, 2], [6, 6]]);
    expect((await store.get('/inventory/items?low=true')).body.items.map((i: { id: string }) => i.id)).toEqual([ids.paper]);
    expect((await store.delete(`/inventory/items/${ids.paper}`)).status).toBe(409);
    await expect(t.prisma.stockMovement.deleteMany({ where: { itemId: ids.paper } })).rejects.toThrow(/append-only/);
  });

  it('needs a second person to approve a purchase order', async () => {
    ids.supplier = (await store.post('/inventory/suppliers', { name: 'City Stationers', phone: '042-1234567' })).body.id;
    expect((await store.post('/inventory/suppliers', { name: 'City Stationers' })).status).toBe(409);
    const body = { campusId: org.campuses.a, supplierId: ids.supplier, lines: [{ itemId: ids.paper, quantity: 10, unitPrice: 1450.5 }, { itemId: ids.chalk, quantity: 4, unitPrice: 200 }] };
    expect((await store.post('/inventory/orders', { ...body, lines: [body.lines[0], body.lines[0]] })).status).toBe(400);
    const o = await store.post('/inventory/orders', body);
    expect(o.body).toMatchObject({ status: 'PENDING', total: 15305, canDecide: false, canCancel: true });
    ids.order = o.body.id;
    expect((await store.post(`/inventory/orders/${ids.order}/receive`, { lines: [{ lineId: o.body.lines[0].id, quantity: 1 }] })).status).toBe(409);
    expect((await store.post(`/inventory/orders/${ids.order}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await other.get(`/inventory/orders/${ids.order}`)).status).toBe(404);
    expect((await store2.post(`/inventory/orders/${ids.order}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
  });

  it('receives deliveries into stock, never more than was ordered', async () => {
    const o = (await store.get(`/inventory/orders/${ids.order}`)).body;
    const [paper, chalk] = [ids.paper, ids.chalk].map((id) => o.lines.find((l: { item: { id: string } }) => l.item.id === id).id) as [string, string];
    const receive = (lines: object[]) => store.post(`/inventory/orders/${ids.order}/receive`, { lines });
    const race = await Promise.all([receive([{ lineId: paper, quantity: 6 }]), receive([{ lineId: paper, quantity: 6 }])]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 400]);
    expect((await receive([{ lineId: chalk, quantity: 1 }])).body).toMatchObject({ status: 'PARTIALLY_RECEIVED', receivedValue: 8903 });
    expect(await stock(ids.paper)).toMatchObject({ quantity: 9, isLow: false });
    expect((await store2.post(`/inventory/orders/${ids.order}/cancel`)).status).toBe(409);
    expect((await store.post(`/inventory/orders/${ids.order}/close`)).body).toMatchObject({ status: 'CLOSED', canBill: true });
  });

  it('sends the bill for what arrived through expense approval', async () => {
    const accountId = (await store.get('/expenses/options')).body.accounts[0].id;
    const bill = { accountId, billReference: 'INV-77', billDate: today };
    const done = await store.post(`/inventory/orders/${ids.order}/bill`, bill);
    expect(done.body).toMatchObject({ canBill: false, expense: { status: 'PENDING' } });
    expect((await store.post(`/inventory/orders/${ids.order}/bill`, bill)).status).toBe(409);
    const expense = (await finance.get('/expenses')).body.items[0];
    expect(expense).toMatchObject({ payee: 'City Stationers', amount: 8903, billReference: 'INV-77' });
    // A rejected bill can be sent again.
    expect((await finance.post(`/expenses/${expense.id}/decision`, { decision: 'REJECTED', note: 'Wrong account' })).status).toBe(201);
    expect((await store.get(`/inventory/orders/${ids.order}`)).body.canBill).toBe(true);
    expect((await store.post(`/inventory/orders/${ids.order}/bill`, bill)).status).toBe(201);
  });

  it('follows assets until they are disposed of', async () => {
    const a = await store.post('/inventory/assets', { campusId: org.campuses.a, name: 'Projector', cost: 85000, purchasedOn: addDays(today, -10) });
    expect(a.body).toMatchObject({ tag: expect.stringMatching(/^AST-\d{4}-\d{4}$/), status: 'IN_STORE', purchasedOn: addDays(today, -10) });
    const update = (body: object) => store.put(`/inventory/assets/${a.body.id}`, { name: 'Projector', ...body });
    expect((await update({ status: 'IN_USE', location: 'Room 4', heldBy: 'Science dept' })).body).toMatchObject({ status: 'IN_USE', heldBy: 'Science dept' });
    expect((await update({ status: 'DISPOSED', note: 'Burnt out' })).status).toBe(200);
    expect((await update({ status: 'IN_USE' })).status).toBe(409);
    expect((await store.get('/inventory/assets?status=DISPOSED')).body.items).toHaveLength(1);
  });
});
