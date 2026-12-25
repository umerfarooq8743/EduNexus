import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, toDateOnly, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let librarian: Client;
let other: Client; // librarian of the other campus
let teacher: Client;
let finance: Client;
const today = todayIso();
const ids = {} as Record<'s1' | 's2' | 'away' | 'e1' | 'book' | 'loan', string>;
let copies: string[] = [];

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const A = org.campuses.a;
  const as = async (role: string, campusId: string) => loginAs(t.app, (await createUser(t.prisma, org, [{ role, campusId }])).email);
  librarian = await as('librarian', A);
  other = await as('librarian', org.campuses.b);
  teacher = await as('teacher', A);
  finance = await as('finance_manager', A);
  const student = async (n: string, campusId: string) =>
    (await t.prisma.student.create({ data: { organizationId: org.organizationId, campusId, admissionNumber: `ADM-${n}`, firstName: 'Student', lastName: n, gender: 'MALE', dateOfBirth: toDateOnly('2014-01-01'), admissionDate: toDateOnly(today) } })).id;
  ids.s1 = await student('One', A);
  ids.s2 = await student('Two', A);
  ids.away = await student('Away', org.campuses.b);
  ids.e1 = (await t.prisma.employee.create({ data: { organizationId: org.organizationId, campusId: A, employeeNumber: 'E-1', firstName: 'Ayesha', lastName: 'Teacher', gender: 'FEMALE', joinDate: toDateOnly('2024-01-01') } })).id;
});
afterAll(() => t.close());

const issue = (accessionNumber: string, who: object) => librarian.post('/library/loans', { accessionNumber, ...who });
const late = (loanId: string, days: number) => t.prisma.libraryLoan.update({ where: { id: loanId }, data: { issuedOn: toDateOnly(addDays(today, -30)), dueDate: toDateOnly(addDays(today, -days)) } });

describe('library', () => {
  it('sets lending rules and adds a book with numbered copies', async () => {
    expect((await librarian.put('/library/settings', { studentDays: 7, staffDays: 30, studentLimit: 2, staffLimit: 5, maxRenewals: 1, finePerDay: 10 })).status).toBe(200);
    expect((await teacher.get('/library/books')).status).toBe(403);
    expect((await librarian.post('/library/books', { campusId: org.campuses.a, title: 'Physics', author: 'A. Khan', isbn: '123' })).status).toBe(400);
    expect((await librarian.post('/library/books', { campusId: org.campuses.b, title: 'Physics', author: 'A. Khan' })).status).toBe(404);
    const b = await librarian.post('/library/books', { campusId: org.campuses.a, title: 'Physics', author: 'A. Khan', isbn: '978-0-306-40615-7', copies: 3 });
    expect(b.body).toMatchObject({ isbn: '9780306406157' });
    ids.book = b.body.id;
    expect((await librarian.post(`/library/books/${ids.book}/copies`, { accessionNumber: 'old-17' })).status).toBe(201);
    expect((await librarian.post(`/library/books/${ids.book}/copies`, { accessionNumber: 'OLD-17' })).status).toBe(409);
    const detail = await librarian.get(`/library/books/${ids.book}`);
    copies = detail.body.copies.map((c: { accessionNumber: string }) => c.accessionNumber);
    expect(copies).toHaveLength(4);
    expect(copies).toContain('OLD-17');
    expect((await other.get(`/library/books/${ids.book}`)).status).toBe(404);
    expect((await librarian.get('/library/books?search=old-17')).body.items[0]).toMatchObject({ copyCount: 4, availableCount: 4 });
  });

  it('lends a copy once, within the limit and the campus', async () => {
    expect((await issue(copies[0]!, { studentId: ids.s1, employeeId: ids.e1 })).status).toBe(400);
    expect((await issue(copies[0]!, { studentId: ids.away })).status).toBe(404);
    const both = await Promise.all([issue(copies[0]!, { studentId: ids.s1 }), issue(copies[0]!, { studentId: ids.s2 })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    ids.loan = both.find((r) => r.status === 201)!.body.id;
    const { body: l } = both.find((r) => r.status === 201)!;
    expect(l).toMatchObject({ issuedOn: today, dueDate: addDays(today, 7), isOverdue: false, fineToday: 0 });
    // Two desks at once can't take one borrower past the limit of 2.
    const who = { employeeId: ids.e1 };
    await librarian.put('/library/settings', { studentDays: 7, staffDays: 30, studentLimit: 2, staffLimit: 1, maxRenewals: 1, finePerDay: 10 });
    const race = await Promise.all([issue(copies[1]!, who), issue(copies[2]!, who)]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await librarian.patch(`/library/copies/${l.copy.id}`, { status: 'WITHDRAWN' })).status).toBe(409);
    expect((await librarian.delete(`/library/books/${ids.book}`)).status).toBe(409);
  });

  it('renews up to the limit but not when overdue', async () => {
    expect((await librarian.post(`/library/loans/${ids.loan}/renew`)).body).toMatchObject({ renewals: 1, canRenew: false });
    expect((await librarian.post(`/library/loans/${ids.loan}/renew`)).status).toBe(409);
    await late(ids.loan, 3);
    const overdue = await librarian.get('/library/loans?view=OVERDUE');
    expect(overdue.body.items).toHaveLength(1);
    expect(overdue.body.items[0]).toMatchObject({ isOverdue: true, fineToday: 30 });
    // No new book until the overdue one is back.
    expect((await issue('OLD-17', { studentId: overdue.body.items[0].student.id })).status).toBe(409);
  });

  it('charges a late fine and posts it when paid', async () => {
    const r = await librarian.post(`/library/loans/${ids.loan}/return`, {});
    expect(r.body).toMatchObject({ returnedOn: today, fineAmount: 30, fineStatus: 'DUE' });
    expect((await librarian.post(`/library/loans/${ids.loan}/return`, {})).status).toBe(409);
    const pay = { action: 'PAID', paidOn: today, method: 'CASH' };
    expect((await librarian.post(`/library/loans/${ids.loan}/fine`, { ...pay, method: 'BANK_TRANSFER' })).status).toBe(400);
    const both = await Promise.all([1, 2].map(() => librarian.post(`/library/loans/${ids.loan}/fine`, pay)));
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    const tb = await finance.get(`/finance/trial-balance?asOf=${today}`);
    const row = (code: string) => tb.body.rows.find((x: { account: { code: string } }) => x.account.code === code);
    expect(row('4100')).toMatchObject({ credit: 30 });
    expect(row('1000')).toMatchObject({ debit: 30 });
  });

  it('records a lost book with a replacement charge that can be waived', async () => {
    const open = (await librarian.get('/library/loans?view=OPEN')).body.items[0];
    expect((await librarian.post(`/library/loans/${open.id}/return`, { replacementCharge: 500 })).status).toBe(400);
    expect((await librarian.post(`/library/loans/${open.id}/return`, { isLost: true, replacementCharge: 500 })).body).toMatchObject({ isLost: true, fineAmount: 500, fineStatus: 'DUE' });
    expect((await librarian.post(`/library/loans/${open.id}/fine`, { action: 'WAIVED', note: 'no' })).status).toBe(400);
    expect((await librarian.post(`/library/loans/${open.id}/fine`, { action: 'WAIVED', note: 'Damaged by flood' })).body.fineStatus).toBe('WAIVED');
    expect((await issue(open.copy.accessionNumber, { studentId: ids.s1 })).status).toBe(409);
    expect((await librarian.get('/library/books')).body.items[0]).toMatchObject({ copyCount: 3, availableCount: 3 });
    // The database itself refuses two borrowers on one loan.
    await expect(t.prisma.libraryLoan.update({ where: { id: open.id }, data: { studentId: ids.s1 } })).rejects.toThrow(/one_borrower/);
  });
});

describe('importing books', () => {
  it('checks every row, saves all or nothing, and skips titles already there', async () => {
    const row = (title: string, over: object = {}) => ({ title, author: 'Import Author', ...over });
    const send = (rows: object[], over: object = {}) => librarian.post('/library/books/import', { campusId: org.campuses.a, rows, ...over });
    expect((await teacher.post('/library/books/import', { campusId: org.campuses.a, rows: [row('X')] })).status).toBe(403);
    expect((await send([row('X')], { campusId: org.campuses.b })).status).toBe(404);
    const bad = await send([row('Import One'), row('Import Two', { copyNumbers: ['old-17'] }), row('Import Three', { copyNumbers: ['N-1', 'n-1'] })]);
    expect(bad.status).toBe(400);
    expect(bad.body.issues.map((i: { path: string }) => i.path)).toEqual(['rows.1.copyNumbers', 'rows.2.copyNumbers']);
    expect(await t.prisma.libraryBook.count({ where: { organizationId: org.organizationId, title: { startsWith: 'Import' } } })).toBe(0);

    const rows = [row('Import One', { copies: 2, price: 450 }), row('Import Two', { copyNumbers: ['shelf-1', 'shelf-2'] }), row(' import  ONE '), row('Import Three', { copies: 0 }), row('Import Four')];
    expect((await send(rows, { dryRun: true })).body).toEqual({ books: 4, copies: 5, skipped: [2], saved: false });
    expect((await send(rows)).body).toMatchObject({ books: 4, copies: 5, saved: true });
    expect((await send(rows)).body).toMatchObject({ books: 0, skipped: [0, 1, 2, 3, 4], saved: false });
    expect((await librarian.get('/library/books?search=SHELF-2')).body.items[0]).toMatchObject({ title: 'Import Two', copyCount: 2 });
  });
});

