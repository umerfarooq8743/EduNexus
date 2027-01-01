import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PAYMENT_METHOD_LABELS, accountForMethod, employeeName, fromCents, lateFine, toCents } from '@school/shared';
import type {
  ImportBooksInput,
  IssueBookInput,
  LibraryBookInput,
  LibraryBookListQuery,
  LibraryCopiesInput,
  LibraryFineInput,
  LibraryLabelsQuery,
  LibraryLoanListQuery,
  LibrarySettingsInput,
  ReturnBookInput,
  UpdateLibraryBookInput,
  UpdateLibraryCopyInput,
} from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { addDays, fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import { nextSequenceBlock } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { STUDENT_BRIEF, assertCampus, financeCampuses as campusesIn, orgToday, yearOf } from '../finance/finance.helpers.js';
import { LedgerService } from '../finance/ledger.service.js';

type Db = Prisma.TransactionClient;

const LOAN_SELECT = {
  id: true,
  campusId: true,
  issuedOn: true,
  dueDate: true,
  renewals: true,
  returnedOn: true,
  isLost: true,
  fineAmount: true,
  fineStatus: true,
  fineNote: true,
  paidOn: true,
  copy: { select: { id: true, accessionNumber: true, book: { select: { id: true, title: true, author: true, price: true } } } },
  student: { select: STUDENT_BRIEF },
  employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true } },
} as const satisfies Prisma.LibraryLoanSelect;
type Loan = Prisma.LibraryLoanGetPayload<{ select: typeof LOAN_SELECT }>;

/** What a student sees of their own loan: no staff notes, no payment details. */
const MY_LOAN_SELECT = {
  id: true,
  issuedOn: true,
  dueDate: true,
  renewals: true,
  returnedOn: true,
  isLost: true,
  fineAmount: true,
  fineStatus: true,
  copy: { select: { accessionNumber: true, book: { select: { title: true, author: true } } } },
} as const satisfies Prisma.LibraryLoanSelect;

const borrowerName = (l: Pick<Loan, 'student' | 'employee'>) => employeeName(l.student ?? l.employee!);

/** Catalogue, circulation and fines. Books belong to a campus and are lent to its students and staff. */
@Injectable()
export class LibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  // ── Rules ──────────────────────────────────────────────────────────────────

  async settings(scope: DataScope): Promise<LibrarySettingsInput> {
    const s = await this.prisma.librarySettings.findUnique({ where: { organizationId: scope.organizationId } });
    return {
      studentDays: s?.studentDays ?? 14,
      staffDays: s?.staffDays ?? 30,
      studentLimit: s?.studentLimit ?? 3,
      staffLimit: s?.staffLimit ?? 5,
      maxRenewals: s?.maxRenewals ?? 1,
      finePerDay: Number(s?.finePerDay ?? 0),
    };
  }

  async saveSettings(scope: DataScope, input: LibrarySettingsInput) {
    const before = await this.settings(scope);
    await this.prisma.$transaction(async (tx) => {
      await tx.librarySettings.upsert({ where: { organizationId: scope.organizationId }, create: { organizationId: scope.organizationId, ...input }, update: input });
      await this.audit.record({ action: 'UPDATE', module: 'library', entityType: 'LibrarySettings', entityId: scope.organizationId, summary: 'Updated the lending rules', before, after: input }, tx);
    });
    return input;
  }

  // ── Catalogue ──────────────────────────────────────────────────────────────

  async books(scope: DataScope, q: LibraryBookListQuery) {
    const where: Prisma.LibraryBookWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: campusesIn(scope, q.campusId) } },
        q.available ? { isActive: true, copies: { some: { status: 'AVAILABLE' } } } : {},
        q.search ? { OR: [...(searchWhere(q.search, ['title', 'author', 'isbn', 'category', 'shelf']) as { OR: Prisma.LibraryBookWhereInput[] }).OR, { copies: { some: { accessionNumber: { equals: q.search, mode: 'insensitive' } } } }] } : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.libraryBook.findMany({
        where,
        include: { campus: { select: { id: true, name: true } }, copies: { select: { status: true } } },
        orderBy: orderByFor(q, ['title', 'author', 'createdAt'], [{ title: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.libraryBook.count({ where }),
    ]);
    const items = rows.map(({ copies, ...b }) => ({ ...b, copyCount: copies.filter((c) => c.status === 'AVAILABLE' || c.status === 'ON_LOAN').length, availableCount: copies.filter((c) => c.status === 'AVAILABLE').length }));
    return paginated(present(items), total, q);
  }

  async book(scope: DataScope, id: string) {
    const b = await this.prisma.libraryBook.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } },
      include: { campus: { select: { id: true, name: true } }, copies: { orderBy: { accessionNumber: 'asc' }, include: { loans: { where: { returnedOn: null }, select: LOAN_SELECT } } } },
    });
    if (!b) throw new NotFoundException('Book not found.');
    return present({ ...b, copies: b.copies.map(({ loans, ...c }) => ({ ...c, loan: loans[0] ?? null })) });
  }

  async createBook(scope: DataScope, input: LibraryBookInput) {
    assertCampus(scope, input.campusId);
    const { copies, ...data } = input;
    const today = await orgToday(this.prisma, scope.organizationId);
    return this.prisma.$transaction(async (tx) => {
      const b = await tx.libraryBook.create({ data: { organizationId: scope.organizationId, ...data } });
      await this.numberCopies(tx, scope.organizationId, b.id, copies, today);
      await this.audit.record({ action: 'CREATE', module: 'library', entityType: 'LibraryBook', entityId: b.id, campusId: b.campusId, summary: `Added book ${b.title} (${copies} ${copies === 1 ? 'copy' : 'copies'})` }, tx);
      return present(b);
    });
  }

  /**
   * Books from a spreadsheet. A title and author already in the campus catalogue are skipped, so a file can be sent
   * again. Nothing is saved unless every row can be.
   */
  async importBooks(scope: DataScope, input: ImportBooksInput) {
    assertCampus(scope, input.campusId);
    const { organizationId } = scope;
    const key = (b: { title: string; author: string }) => `${b.title}\n${b.author}`.toLowerCase().replace(/\s+/g, ' ');
    const numbers = input.rows.flatMap((r) => r.copyNumbers);
    const [existing, taken, today] = await Promise.all([
      this.prisma.libraryBook.findMany({ where: { organizationId, campusId: input.campusId }, select: { title: true, author: true } }),
      this.prisma.libraryCopy.findMany({ where: { organizationId, accessionNumber: { in: numbers } }, select: { accessionNumber: true } }),
      orgToday(this.prisma, organizationId),
    ]);
    const known = new Set(existing.map(key));
    const used = new Set(taken.map((c) => c.accessionNumber));
    const issues: { path: string; message: string }[] = [];
    const skipped: number[] = [];
    const books = input.rows.flatMap((r, i) => {
      if (known.has(key(r))) {
        skipped.push(i);
        return [];
      }
      known.add(key(r));
      for (const n of r.copyNumbers) {
        if (used.has(n)) issues.push({ path: `rows.${i}.copyNumbers`, message: `Another copy already has the number ${n}` });
        used.add(n);
      }
      return [r];
    });
    if (issues.length) throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Some copy numbers are already in use.', issues: issues.slice(0, 50) });
    const copiesOf = (r: (typeof books)[number]) => (r.copyNumbers.length ? 0 : (r.copies ?? 1));
    const result = { books: books.length, copies: books.reduce((n, r) => n + r.copyNumbers.length + copiesOf(r), 0), skipped };
    if (input.dryRun || !books.length) return { ...result, saved: false };
    await this.prisma.$transaction(
      async (tx) => {
        for (const r of books) {
          const { copies: _copies, copyNumbers, ...data } = r;
          const b = await tx.libraryBook.create({ data: { organizationId, campusId: input.campusId, ...data }, select: { id: true } });
          if (copyNumbers.length) await tx.libraryCopy.createMany({ data: copyNumbers.map((accessionNumber) => ({ organizationId, bookId: b.id, accessionNumber })) });
          else await this.numberCopies(tx, organizationId, b.id, copiesOf(r), today);
        }
        await this.audit.record({ action: 'IMPORT', module: 'library', entityType: 'LibraryBook', campusId: input.campusId, summary: `Imported ${result.books} books (${result.copies} copies)` }, tx);
      },
      { timeout: 180_000 },
    );
    return { ...result, saved: true };
  }

  async updateBook(scope: DataScope, id: string, input: UpdateLibraryBookInput) {
    const before = await this.findBook(scope, id);
    return this.prisma.$transaction(async (tx) => {
      const b = await tx.libraryBook.update({ where: { id }, data: input });
      await this.audit.record({ action: 'UPDATE', module: 'library', entityType: 'LibraryBook', entityId: id, campusId: b.campusId, summary: `Updated book ${b.title}`, before, after: b }, tx);
      return present(b);
    });
  }

  async removeBook(scope: DataScope, id: string) {
    const b = await this.findBook(scope, id);
    if (await this.prisma.libraryLoan.count({ where: { copy: { bookId: id } } })) throw new ConflictException('This book has been lent before, so its history must stay. Mark it inactive instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.libraryCopy.deleteMany({ where: { bookId: id } });
      await tx.libraryBook.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'library', entityType: 'LibraryBook', entityId: id, campusId: b.campusId, summary: `Deleted book ${b.title}`, before: b }, tx);
    });
  }

  async addCopies(scope: DataScope, bookId: string, input: LibraryCopiesInput) {
    const b = await this.findBook(scope, bookId);
    const today = await orgToday(this.prisma, scope.organizationId);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (input.accessionNumber) await tx.libraryCopy.create({ data: { organizationId: scope.organizationId, bookId, accessionNumber: input.accessionNumber } });
        else await this.numberCopies(tx, scope.organizationId, bookId, input.count, today);
        await this.audit.record({ action: 'CREATE', module: 'library', entityType: 'LibraryBook', entityId: bookId, campusId: b.campusId, summary: `Added ${input.accessionNumber ?? input.count} ${input.count === 1 ? 'copy' : 'copies'} of ${b.title}` }, tx);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Another copy already has this number.');
      throw e;
    }
    return this.book(scope, bookId);
  }

  /** Numbers like LB-2026-00012; numbers already typed in by hand are skipped. */
  private async numberCopies(tx: Db, organizationId: string, bookId: string, count: number, today: string) {
    const year = yearOf(today);
    for (let left = count; left > 0; ) {
      const numbers = await nextSequenceBlock(tx, organizationId, 'LB', year, left);
      const made = await tx.libraryCopy.createMany({ data: numbers.map((accessionNumber) => ({ organizationId, bookId, accessionNumber })), skipDuplicates: true });
      left -= made.count;
    }
  }

  async updateCopy(scope: DataScope, id: string, input: UpdateLibraryCopyInput) {
    const c = await this.prisma.libraryCopy.findFirst({ where: { id, organizationId: scope.organizationId, book: { campusId: { in: campusesIn(scope) } } }, include: { book: { select: { id: true, title: true, campusId: true } } } });
    if (!c) throw new NotFoundException('Copy not found.');
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.libraryCopy.updateMany({ where: { id, status: { not: 'ON_LOAN' } }, data: input });
      if (!count) throw new ConflictException('This copy is on loan. Return it first.');
      await this.audit.record({ action: 'UPDATE', module: 'library', entityType: 'LibraryCopy', entityId: id, campusId: c.book.campusId, summary: `Marked copy ${c.accessionNumber} of ${c.book.title} as ${input.status.toLowerCase()}` }, tx);
    });
    return this.book(scope, c.book.id);
  }

  // ── Circulation ────────────────────────────────────────────────────────────

  async loans(scope: DataScope, q: LibraryLoanListQuery) {
    const [today, rules] = await Promise.all([orgToday(this.prisma, scope.organizationId), this.settings(scope)]);
    const person = (search: string, number: string) => ({ OR: [{ firstName: { contains: search, mode: 'insensitive' as const } }, { lastName: { contains: search, mode: 'insensitive' as const } }, { [number]: { contains: search, mode: 'insensitive' as const } }] });
    const where: Prisma.LibraryLoanWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: campusesIn(scope, q.campusId) } },
        q.studentId ? { studentId: q.studentId } : {},
        q.employeeId ? { employeeId: q.employeeId } : {},
        q.fineStatus ? { fineStatus: q.fineStatus } : {},
        q.accessionNumber ? { copy: { accessionNumber: q.accessionNumber } } : {},
        q.view === 'OPEN' ? { returnedOn: null } : q.view === 'OVERDUE' ? { returnedOn: null, dueDate: { lt: toDateOnly(today) } } : q.view === 'RETURNED' ? { returnedOn: { not: null } } : {},
        q.search
          ? {
              OR: [
                { copy: { accessionNumber: { contains: q.search, mode: 'insensitive' } } },
                { copy: { book: { title: { contains: q.search, mode: 'insensitive' } } } },
                { student: person(q.search, 'admissionNumber') },
                { employee: person(q.search, 'employeeNumber') },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.libraryLoan.findMany({ where, select: LOAN_SELECT, orderBy: orderByFor(q, ['issuedOn', 'dueDate', 'fineAmount'], [{ dueDate: q.view === 'RETURNED' ? 'desc' : 'asc' }, { id: 'asc' }]), ...pageArgs(q) }),
      this.prisma.libraryLoan.count({ where }),
    ]);
    return paginated(items.map((l) => this.view(l, today, rules)), total, q);
  }

  /** Adds what the fine would be today, so the desk can tell the borrower before taking the book back. */
  private view(l: Loan, today: string, rules: LibrarySettingsInput) {
    const open = !l.returnedOn;
    const due = fromDateOnly(l.dueDate);
    return present({ ...l, isOverdue: open && due < today, fineToday: open ? lateFine(due, today, rules.finePerDay) : 0, canRenew: open && l.renewals < rules.maxRenewals && due >= today });
  }

  async issue(scope: DataScope, userId: string, input: IssueBookInput) {
    const copy = await this.prisma.libraryCopy.findFirst({
      where: { organizationId: scope.organizationId, accessionNumber: input.accessionNumber, book: { campusId: { in: campusesIn(scope) } } },
      include: { book: { select: { title: true, campusId: true, isActive: true } } },
    });
    if (!copy) throw new NotFoundException(`No copy has the number ${input.accessionNumber}.`);
    if (!copy.book.isActive) throw new ConflictException('This book is inactive and cannot be lent.');
    const { campusId } = copy.book;
    const [rules, today] = await Promise.all([this.settings(scope), orgToday(this.prisma, scope.organizationId)]);
    const dueDate = input.dueDate ?? addDays(today, input.studentId ? rules.studentDays : rules.staffDays);
    if (dueDate < today) throw new BadRequestException('The due date cannot be in the past.');
    if (dueDate > addDays(today, 365)) throw new BadRequestException('The due date must be within a year.');
    return this.prisma.$transaction(async (tx) => {
      // Lock the borrower so two desks can't both take them past the limit.
      const borrower = { studentId: input.studentId ?? null, employeeId: input.employeeId ?? null };
      if (input.studentId) {
        await tx.$queryRaw`SELECT "id" FROM "students" WHERE "id" = ${input.studentId}::uuid FOR UPDATE`;
        const s = await tx.student.findFirst({ where: { id: input.studentId, organizationId: scope.organizationId, campusId }, select: { status: true } });
        if (!s) throw new NotFoundException('Student not found at this campus.');
        if (s.status !== 'ACTIVE') throw new BadRequestException('Only active students can borrow books.');
      } else {
        await tx.$queryRaw`SELECT "id" FROM "employees" WHERE "id" = ${input.employeeId!}::uuid FOR UPDATE`;
        const e = await tx.employee.findFirst({ where: { id: input.employeeId!, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, select: { status: true } });
        if (!e) throw new NotFoundException('Employee not found.');
        if (e.status !== 'ACTIVE') throw new BadRequestException('Only active employees can borrow books.');
      }
      const limit = input.studentId ? rules.studentLimit : rules.staffLimit;
      if ((await tx.libraryLoan.count({ where: { ...borrower, returnedOn: null } })) >= limit) throw new ConflictException(`This borrower already has ${limit} ${limit === 1 ? 'book' : 'books'}, the most allowed.`);
      if (await tx.libraryLoan.count({ where: { ...borrower, returnedOn: null, dueDate: { lt: toDateOnly(today) } } })) throw new ConflictException('This borrower has an overdue book. Take it back first.');
      const { count } = await tx.libraryCopy.updateMany({ where: { id: copy.id, status: 'AVAILABLE' }, data: { status: 'ON_LOAN' } });
      if (!count) throw new ConflictException('This copy is not available.');
      const l = await tx.libraryLoan.create({ data: { organizationId: scope.organizationId, campusId, copyId: copy.id, ...borrower, issuedOn: toDateOnly(today), dueDate: toDateOnly(dueDate), issuedById: userId }, select: LOAN_SELECT });
      await this.log(tx, 'CREATE', l, 'Issued');
      return this.view(l, today, rules);
    });
  }

  async renew(scope: DataScope, id: string) {
    const l = await this.findLoan(scope, id);
    const [rules, today] = await Promise.all([this.settings(scope), orgToday(this.prisma, scope.organizationId)]);
    if (l.returnedOn) throw new ConflictException('This book was already returned.');
    if (fromDateOnly(l.dueDate) < today) throw new ConflictException('An overdue book cannot be renewed. Take it back first.');
    if (l.renewals >= rules.maxRenewals) throw new ConflictException(rules.maxRenewals ? `This loan was already renewed ${rules.maxRenewals} ${rules.maxRenewals === 1 ? 'time' : 'times'}, the most allowed.` : 'Renewals are not allowed.');
    const dueDate = toDateOnly(addDays(today, l.student ? rules.studentDays : rules.staffDays));
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.libraryLoan.updateMany({ where: { id, returnedOn: null, renewals: l.renewals }, data: { dueDate, renewals: l.renewals + 1 } });
      if (!count) throw new ConflictException('This loan was changed by someone else. Reload and try again.');
      await this.log(tx, 'UPDATE', l, 'Renewed');
      return this.view(await tx.libraryLoan.findUniqueOrThrow({ where: { id }, select: LOAN_SELECT }), today, rules);
    });
  }

  /** Take a book back, or record it as lost. Late days (and a lost book's replacement) become a fine. */
  async return(scope: DataScope, userId: string, id: string, input: ReturnBookInput) {
    const l = await this.findLoan(scope, id);
    const [rules, today] = await Promise.all([this.settings(scope), orgToday(this.prisma, scope.organizationId)]);
    if (l.returnedOn) throw new ConflictException('This book was already returned.');
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.libraryLoan.findUniqueOrThrow({ where: { id }, select: { dueDate: true } });
      const fine = fromCents(toCents(lateFine(fromDateOnly(current.dueDate), today, rules.finePerDay)) + toCents(input.replacementCharge));
      const { count } = await tx.libraryLoan.updateMany({
        where: { id, returnedOn: null, dueDate: current.dueDate },
        data: { returnedOn: toDateOnly(today), returnedById: userId, isLost: input.isLost, fineAmount: fine, fineStatus: fine > 0 ? 'DUE' : 'NONE', fineNote: input.note },
      });
      if (!count) throw new ConflictException('This loan was changed by someone else. Reload and try again.');
      await tx.libraryCopy.update({ where: { id: l.copy.id }, data: { status: input.isLost ? 'LOST' : 'AVAILABLE' } });
      await this.log(tx, 'UPDATE', l, input.isLost ? 'Recorded as lost' : 'Returned', fine > 0 ? `; fine ${fine.toFixed(2)}` : '');
      return this.view(await tx.libraryLoan.findUniqueOrThrow({ where: { id }, select: LOAN_SELECT }), today, rules);
    });
  }

  /** Collect a fine (Dr cash or bank, Cr library fines) or waive it with a reason. */
  async settleFine(scope: DataScope, userId: string, id: string, input: LibraryFineInput) {
    const l = await this.findLoan(scope, id);
    if (l.fineStatus !== 'DUE') throw new ConflictException('There is no unpaid fine on this loan.');
    const [rules, today] = await Promise.all([this.settings(scope), orgToday(this.prisma, scope.organizationId)]);
    if (input.action === 'PAID' && (input.paidOn > today || input.paidOn < fromDateOnly(l.returnedOn!))) throw new BadRequestException('The payment date must be between the return date and today.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.libraryLoan.updateMany({
        where: { id, fineStatus: 'DUE' },
        data: { fineStatus: input.action, fineSettledById: userId, ...(input.action === 'PAID' ? { paidOn: toDateOnly(input.paidOn), paymentMethod: input.method, paymentReference: input.reference } : { fineNote: input.note }) },
      });
      if (!count) throw new ConflictException('This fine was already settled.');
      const amount = Number(l.fineAmount);
      if (input.action === 'PAID') {
        const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
        await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: l.campusId,
          entryDate: input.paidOn,
          source: 'LIBRARY_FINE',
          sourceId: id,
          memo: `Library fine from ${borrowerName(l)} for ${l.copy.accessionNumber} (${PAYMENT_METHOD_LABELS[input.method]})`,
          userId,
          lines: [
            { accountId: acc[accountForMethod(input.method)], debit: amount, credit: 0 },
            { accountId: acc.LIBRARY_FINES, debit: 0, credit: amount },
          ],
        });
      }
      await this.audit.record({ action: input.action === 'PAID' ? 'PAYMENT_RECEIVED' : 'CANCEL', module: 'library', entityType: 'LibraryLoan', entityId: id, campusId: l.campusId, summary: `${input.action === 'PAID' ? 'Collected' : 'Waived'} library fine of ${amount.toFixed(2)} from ${borrowerName(l)}${input.action === 'WAIVED' ? `: ${input.note}` : ''}` }, tx);
      return this.view(await tx.libraryLoan.findUniqueOrThrow({ where: { id }, select: LOAN_SELECT }), today, rules);
    });
  }

  // ── Labels ─────────────────────────────────────────────────────────────────

  /** Copies to print barcode labels for: every copy of the chosen books plus the chosen copies, at most 500. */
  async labels(scope: DataScope, q: LibraryLabelsQuery) {
    const where: Prisma.LibraryCopyWhereInput = {
      organizationId: scope.organizationId,
      book: { campusId: { in: campusesIn(scope) } },
      OR: [...(q.bookIds.length ? [{ bookId: { in: q.bookIds } }] : []), ...(q.copyIds.length ? [{ id: { in: q.copyIds } }] : [])],
    };
    const [items, total] = await Promise.all([
      this.prisma.libraryCopy.findMany({ where, select: { id: true, accessionNumber: true, book: { select: { title: true, author: true, shelf: true, campus: { select: { name: true } } } } }, orderBy: [{ book: { title: 'asc' } }, { accessionNumber: 'asc' }], take: 500 }),
      this.prisma.libraryCopy.count({ where }),
    ]);
    return { total, limit: 500, items };
  }

  // ── Student self-service ───────────────────────────────────────────────────

  /**
   * The signed-in student's own loans and fines, read-only. The student is found by the account linked to the record,
   * never by an id from the request, so nobody can see someone else's loans here.
   */
  async myLoans(scope: DataScope, userId: string) {
    const student = await this.prisma.student.findFirst({
      where: { userId, organizationId: scope.organizationId, deletedAt: null, campusId: { in: [...scope.campusIds] } },
      select: { id: true, firstName: true, lastName: true, admissionNumber: true },
    });
    if (!student) return { student: null, open: [], history: [], finesDue: 0, rules: null };
    const [rules, today, open, history, fines] = await Promise.all([
      this.settings(scope),
      orgToday(this.prisma, scope.organizationId),
      this.prisma.libraryLoan.findMany({ where: { studentId: student.id, returnedOn: null }, select: MY_LOAN_SELECT, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] }),
      this.prisma.libraryLoan.findMany({ where: { studentId: student.id, returnedOn: { not: null } }, select: MY_LOAN_SELECT, orderBy: [{ returnedOn: 'desc' }, { id: 'desc' }], take: 100 }),
      this.prisma.libraryLoan.aggregate({ where: { studentId: student.id, fineStatus: 'DUE' }, _sum: { fineAmount: true } }),
    ]);
    const view = (l: (typeof open)[number]) => {
      const due = fromDateOnly(l.dueDate);
      const isOpen = !l.returnedOn;
      return present({ ...l, isOverdue: isOpen && due < today, fineToday: isOpen ? lateFine(due, today, rules.finePerDay) : 0 });
    };
    return {
      student,
      open: open.map(view),
      history: history.map(view),
      finesDue: Number(fines._sum.fineAmount ?? 0),
      rules: { studentDays: rules.studentDays, studentLimit: rules.studentLimit, maxRenewals: rules.maxRenewals, finePerDay: rules.finePerDay },
    };
  }

  private log(tx: Db, action: 'CREATE' | 'UPDATE', l: Loan, verb: string, extra = '') {
    return this.audit.record({ action, module: 'library', entityType: 'LibraryLoan', entityId: l.id, campusId: l.campusId, summary: `${verb} ${l.copy.book.title} (${l.copy.accessionNumber}) · ${borrowerName(l)}${extra}` }, tx);
  }
  private async findBook(scope: DataScope, id: string) {
    const b = await this.prisma.libraryBook.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } } });
    if (!b) throw new NotFoundException('Book not found.');
    return b;
  }
  private async findLoan(scope: DataScope, id: string): Promise<Loan> {
    const l = await this.prisma.libraryLoan.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, select: LOAN_SELECT });
    if (!l) throw new NotFoundException('Loan not found.');
    return l;
  }
}
