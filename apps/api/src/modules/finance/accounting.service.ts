import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DEBIT_NORMAL, balanceSheet, fromCents, incomeStatement, normalBalance, toCents, type AccountTotals } from '@school/shared';
import type { IncomeStatementQuery, JournalInput, JournalListQuery, LedgerAccountInput, ReverseJournalInput, TrialBalanceQuery, UpdateLedgerAccountInput } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { financeCampuses } from './finance.helpers.js';
import { LedgerService } from './ledger.service.js';

const ENTRY_SELECT = {
  id: true,
  campusId: true,
  number: true,
  entryDate: true,
  source: true,
  sourceId: true,
  memo: true,
  reversalOfId: true,
  createdAt: true,
  campus: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  reversal: { select: { id: true, number: true } },
  reversalOf: { select: { id: true, number: true } },
  lines: {
    select: { id: true, position: true, debit: true, credit: true, note: true, account: { select: { id: true, code: true, name: true, type: true } } },
    orderBy: { position: 'asc' },
  },
} as const satisfies Prisma.JournalEntrySelect;

@Injectable()
export class AccountingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  /** Journals the viewer may see: their campuses, plus organization-level journals for org-wide holders. */
  private entryWhere(scope: DataScope, campusId?: string | null): Prisma.JournalEntryWhereInput {
    const campusIds = financeCampuses(scope, campusId);
    const or: Prisma.JournalEntryWhereInput[] = [{ campusId: { in: campusIds } }];
    if (scope.organizationWide && !campusId) or.push({ campusId: null });
    return { organizationId: scope.organizationId, OR: or };
  }

  async accounts(scope: DataScope) {
    await this.ledger.systemAccounts(this.prisma, scope.organizationId);
    const [accounts, sums] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ where: { organizationId: scope.organizationId }, orderBy: { code: 'asc' } }),
      this.prisma.journalLine.groupBy({ by: ['accountId'], where: { entry: this.entryWhere(scope) }, _sum: { debit: true, credit: true } }),
    ]);
    const by = new Map(sums.map((s) => [s.accountId, s._sum]));
    return {
      items: present(
        accounts.map((a) => {
          const s = by.get(a.id);
          const debit = s?.debit?.toNumber() ?? 0;
          const credit = s?.credit?.toNumber() ?? 0;
          return { ...a, isSystem: a.systemKey !== null, debit, credit, balance: normalBalance(a.type, debit, credit) };
        }),
      ),
    };
  }

  async createAccount(scope: DataScope, input: LedgerAccountInput) {
    await this.ledger.systemAccounts(this.prisma, scope.organizationId);
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.ledgerAccount.create({ data: { organizationId: scope.organizationId, ...input } });
      await this.audit.record({ action: 'CREATE', module: 'finance', entityType: 'LedgerAccount', entityId: a.id, summary: `Created account ${a.code} ${a.name}`, after: a }, tx);
      return a;
    });
  }

  async updateAccount(scope: DataScope, id: string, input: UpdateLedgerAccountInput) {
    const before = await this.prisma.ledgerAccount.findFirst({ where: { id, organizationId: scope.organizationId } });
    if (!before) throw new NotFoundException('Account not found.');
    if (before.systemKey && input.isActive === false) throw new ConflictException('System accounts are used by fee posting and cannot be deactivated.');
    if (before.isActive && input.isActive === false) {
      const heads = await this.prisma.feeHead.findMany({ where: { organizationId: scope.organizationId, incomeAccountId: id }, select: { name: true }, orderBy: { name: 'asc' } });
      if (heads.length) throw new ConflictException(`Fee heads are credited to this account (${heads.map((h) => h.name).join(', ')}). Choose another income account for them first.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.ledgerAccount.update({ where: { id }, data: input });
      await this.audit.record({ action: 'UPDATE', module: 'finance', entityType: 'LedgerAccount', entityId: id, summary: `Updated account ${a.code} ${a.name}`, before, after: a }, tx);
      return a;
    });
  }

  async journals(scope: DataScope, q: JournalListQuery) {
    const where: Prisma.JournalEntryWhereInput = {
      AND: [
        this.entryWhere(scope, q.campusId),
        q.accountId ? { lines: { some: { accountId: q.accountId } } } : {},
        q.from ? { entryDate: { gte: toDateOnly(q.from) } } : {},
        q.to ? { entryDate: { lte: toDateOnly(q.to) } } : {},
        q.search ? { OR: [{ number: { contains: q.search, mode: 'insensitive' } }, { memo: { contains: q.search, mode: 'insensitive' } }] } : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.journalEntry.findMany({ where, select: ENTRY_SELECT, orderBy: orderByFor(q, ['entryDate', 'number', 'createdAt'], [{ entryDate: 'desc' }, { createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.journalEntry.count({ where }),
    ]);
    return paginated(
      present(items.map((e) => ({ ...e, total: fromCents(e.lines.reduce((t, l) => t + toCents(l.debit.toNumber()), 0)) }))),
      total,
      q,
    );
  }

  async journal(scope: DataScope, id: string) {
    const e = await this.prisma.journalEntry.findFirst({ where: { AND: [{ id }, this.entryWhere(scope)] }, select: ENTRY_SELECT });
    if (!e) throw new NotFoundException('Journal entry not found.');
    return present(e);
  }

  /** Manual journals (opening balances, adjustments). Balanced by validation and again by the database. */
  async createManual(scope: DataScope, userId: string, input: JournalInput) {
    if (input.campusId && !financeCampuses(scope).includes(input.campusId)) throw new NotFoundException('Campus not found.');
    if (!input.campusId && !scope.organizationWide) throw new BadRequestException('Choose a campus for this journal.');
    const ids = [...new Set(input.lines.map((l) => l.accountId))];
    const active = await this.prisma.ledgerAccount.count({ where: { id: { in: ids }, organizationId: scope.organizationId, isActive: true } });
    if (active !== ids.length) throw new BadRequestException('Every line must use an active account.');
    return this.prisma.$transaction(async (tx) => {
      const e = await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: input.campusId,
        entryDate: input.entryDate,
        source: 'MANUAL',
        memo: input.memo,
        userId,
        compact: false,
        lines: input.lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, note: l.note ?? null })),
      });
      await this.audit.record({ action: 'CREATE', module: 'finance', entityType: 'JournalEntry', entityId: e.id, campusId: input.campusId, summary: `Posted manual journal ${e.number}: ${input.memo}` }, tx);
      return present(await tx.journalEntry.findUniqueOrThrow({ where: { id: e.id }, select: ENTRY_SELECT }));
    });
  }

  /** Only manual journals are reversed here; fee postings are reversed through their own operation. */
  async reverseManual(scope: DataScope, userId: string, id: string, input: ReverseJournalInput) {
    const e = await this.prisma.journalEntry.findFirst({ where: { AND: [{ id }, this.entryWhere(scope)] }, select: ENTRY_SELECT });
    if (!e) throw new NotFoundException('Journal entry not found.');
    if (e.source !== 'MANUAL') throw new ConflictException('Automatic postings are corrected where they came from: reverse the payment, expense or refund, or cancel the voucher.');
    if (e.reversal) throw new ConflictException('This journal has already been reversed.');
    if (input.entryDate < e.entryDate.toISOString().slice(0, 10)) throw new BadRequestException('A reversal cannot be dated before the original journal.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const r = await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: e.campusId,
          entryDate: input.entryDate,
          source: 'MANUAL_REVERSAL',
          sourceId: e.id,
          memo: `Reversal of ${e.number}: ${input.reason}`,
          userId,
          compact: false,
          reversalOfId: e.id,
          lines: e.lines.map((l) => ({ accountId: l.account.id, debit: l.credit.toNumber(), credit: l.debit.toNumber(), note: l.note })),
        });
        await this.audit.record({ action: 'REVERSE', module: 'finance', entityType: 'JournalEntry', entityId: e.id, campusId: e.campusId, summary: `Reversed journal ${e.number} as ${r.number}: ${input.reason}` }, tx);
        return present(await tx.journalEntry.findUniqueOrThrow({ where: { id: r.id }, select: ENTRY_SELECT }));
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('This journal has already been reversed.');
      throw err;
    }
  }

  /** Balances per account up to a date. Total debits always equal total credits. */
  async trialBalance(scope: DataScope, q: TrialBalanceQuery) {
    await this.ledger.systemAccounts(this.prisma, scope.organizationId);
    const [accounts, sums] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ where: { organizationId: scope.organizationId }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, type: true } }),
      this.prisma.journalLine.groupBy({
        by: ['accountId'],
        where: { entry: { AND: [this.entryWhere(scope, q.campusId), { entryDate: { lte: toDateOnly(q.asOf) } }] } },
        _sum: { debit: true, credit: true },
      }),
    ]);
    const by = new Map(sums.map((s) => [s.accountId, s._sum]));
    const rows = accounts
      .map((a) => {
        const s = by.get(a.id);
        const net = toCents(s?.debit?.toNumber() ?? 0) - toCents(s?.credit?.toNumber() ?? 0);
        return { account: a, debit: net > 0 ? fromCents(net) : 0, credit: net < 0 ? fromCents(-net) : 0, normalSide: DEBIT_NORMAL[a.type] ? 'DEBIT' : 'CREDIT' };
      })
      .filter((r) => r.debit !== 0 || r.credit !== 0);
    const totalDebit = fromCents(rows.reduce((t, r) => t + toCents(r.debit), 0));
    const totalCredit = fromCents(rows.reduce((t, r) => t + toCents(r.credit), 0));
    return { asOf: q.asOf, rows, totalDebit, totalCredit, balanced: toCents(totalDebit) === toCents(totalCredit) };
  }

  /** Movements per account in a date range, for the financial statements. */
  private async totals(scope: DataScope, campusId: string | undefined, entryDate: Prisma.DateTimeFilter, more: Prisma.JournalEntryWhereInput = {}): Promise<AccountTotals[]> {
    const [accounts, sums] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ where: { organizationId: scope.organizationId }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, type: true } }),
      this.prisma.journalLine.groupBy({ by: ['accountId'], where: { entry: { AND: [this.entryWhere(scope, campusId), { entryDate }, more] } }, _sum: { debit: true, credit: true } }),
    ]);
    const by = new Map(sums.map((s) => [s.accountId, s._sum]));
    return accounts.map((account) => ({ account, debit: by.get(account.id)?.debit?.toNumber() ?? 0, credit: by.get(account.id)?.credit?.toNumber() ?? 0 }));
  }

  /** Leaves out closing journals, which would empty a closed year. */
  async incomeStatement(scope: DataScope, q: IncomeStatementQuery) {
    return { from: q.from, to: q.to, ...incomeStatement(await this.totals(scope, q.campusId, { gte: toDateOnly(q.from), lte: toDateOnly(q.to) }, { source: { notIn: ['YEAR_CLOSE', 'YEAR_REOPEN'] } })) };
  }

  async balanceSheet(scope: DataScope, q: TrialBalanceQuery) {
    return { asOf: q.asOf, ...balanceSheet(await this.totals(scope, q.campusId, { lte: toDateOnly(q.asOf) })) };
  }

  /** One account's movements with a running balance. */
  async accountLedger(scope: DataScope, accountId: string, q: JournalListQuery) {
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id: accountId, organizationId: scope.organizationId } });
    if (!account) throw new NotFoundException('Account not found.');
    const entry = this.entryWhere(scope, q.campusId);
    const opening = q.from
      ? await this.prisma.journalLine.aggregate({ where: { accountId, entry: { AND: [entry, { entryDate: { lt: toDateOnly(q.from) } }] } }, _sum: { debit: true, credit: true } })
      : null;
    const lines = await this.prisma.journalLine.findMany({
      where: {
        accountId,
        entry: { AND: [entry, q.from ? { entryDate: { gte: toDateOnly(q.from) } } : {}, q.to ? { entryDate: { lte: toDateOnly(q.to) } } : {}] },
      },
      select: { id: true, debit: true, credit: true, note: true, entry: { select: { id: true, number: true, entryDate: true, memo: true, source: true } } },
      orderBy: [{ entry: { entryDate: 'asc' } }, { entry: { createdAt: 'asc' } }, { position: 'asc' }],
      take: 2000,
    });
    let running = toCents(normalBalance(account.type, opening?._sum.debit?.toNumber() ?? 0, opening?._sum.credit?.toNumber() ?? 0));
    const openingBalance = fromCents(running);
    const rows = lines.map((l) => {
      running += toCents(normalBalance(account.type, l.debit.toNumber(), l.credit.toNumber()));
      return { ...l, balance: fromCents(running) };
    });
    return present({ account, openingBalance, closingBalance: fromCents(running), rows, truncated: lines.length === 2000 });
  }
}
