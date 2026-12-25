import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { closingLines, fromCents, toCents, type AccountTotals } from '@school/shared';
import type { CloseBooksInput, ReopenBooksInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from './finance.helpers.js';
import { LEDGER_LOCK, LedgerService } from './ledger.service.js';

type Db = Prisma.TransactionClient;
const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;

/**
 * Year-end closing for the whole organization. Each campus gets one journal that empties its income and expense
 * accounts into equity on the closing date. After that nothing can be posted on or before that date, until the closing is
 * undone. Profit and loss reports leave these journals out, so past years still read as they were.
 */
@Injectable()
export class ClosingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(scope: DataScope, access: AccessContext) {
    const [items, closedThrough] = await Promise.all([
      this.prisma.bookClosing.findMany({ where: { organizationId: scope.organizationId }, orderBy: [{ throughDate: 'desc' }, { createdAt: 'desc' }], include: { closedBy: PERSON, reopenedBy: PERSON }, take: 50 }),
      this.ledger.closedThrough(this.prisma, scope.organizationId),
    ]);
    const latest = items.find((i) => !i.reopenedAt)?.id;
    return present({ closedThrough, canClose: access.resolveScope('finance:approve', undefined)?.organizationWide === true, items: items.map((i) => ({ ...i, throughDate: fromDateOnly(i.throughDate), isLatest: i.id === latest })) });
  }

  /** What closing would move to equity, by campus. */
  async preview(scope: DataScope, input: CloseBooksInput) {
    this.assertWholeOrganization(scope);
    await this.assertDate(this.prisma, scope.organizationId, input.throughDate);
    const names = new Map((await this.prisma.campus.findMany({ where: { organizationId: scope.organizationId }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    const parts = (await this.open(this.prisma, scope.organizationId, input.throughDate)).map(({ campusId, rows }) => ({ campus: campusId ? names.get(campusId)! : null, net: closingLines(rows, '').net }));
    return { throughDate: input.throughDate, campuses: parts, net: fromCents(parts.reduce((t, p) => t + toCents(p.net), 0)) };
  }

  async close(scope: DataScope, userId: string, input: CloseBooksInput) {
    this.assertWholeOrganization(scope);
    return this.prisma.$transaction(
      async (tx) => {
        await this.lock(tx, scope.organizationId);
        await this.assertDate(tx, scope.organizationId, input.throughDate);
        const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
        const closing = await tx.bookClosing.create({ data: { organizationId: scope.organizationId, throughDate: toDateOnly(input.throughDate), netSurplus: 0, closedById: userId } });
        let net = 0;
        for (const { campusId, rows } of await this.open(tx, scope.organizationId, input.throughDate)) {
          const c = closingLines(rows, acc.CLOSED_SURPLUS);
          if (!c.lines.length) continue;
          net += toCents(c.net);
          await this.ledger.post(tx, { organizationId: scope.organizationId, campusId, entryDate: input.throughDate, source: 'YEAR_CLOSE', sourceId: closing.id, memo: `Books closed through ${input.throughDate}`, userId, lines: c.lines });
        }
        await tx.bookClosing.update({ where: { id: closing.id }, data: { netSurplus: fromCents(net) } });
        await this.audit.record({ action: 'FINALIZE', module: 'finance', entityType: 'BookClosing', entityId: closing.id, summary: `Closed the books through ${input.throughDate} (net ${fromCents(net).toFixed(2)})` }, tx);
        return { id: closing.id, throughDate: input.throughDate, netSurplus: fromCents(net) };
      },
      { timeout: 60_000 },
    );
  }

  /** Undo the latest closing: its journals are reversed on the same date and the period accepts postings again. */
  async reopen(scope: DataScope, userId: string, id: string, input: ReopenBooksInput) {
    this.assertWholeOrganization(scope);
    return this.prisma.$transaction(
      async (tx) => {
        await this.lock(tx, scope.organizationId);
        const c = await tx.bookClosing.findFirst({ where: { id, organizationId: scope.organizationId } });
        if (!c) throw new NotFoundException('Closing not found.');
        if (c.reopenedAt) throw new ConflictException('These books were already reopened.');
        if (await tx.bookClosing.count({ where: { organizationId: scope.organizationId, reopenedAt: null, throughDate: { gt: c.throughDate } } })) throw new ConflictException('Reopen the latest closing first.');
        const entryDate = fromDateOnly(c.throughDate);
        await tx.bookClosing.update({ where: { id }, data: { reopenedAt: new Date(), reopenedById: userId, reopenReason: input.reason } });
        const journals = await tx.journalEntry.findMany({ where: { organizationId: scope.organizationId, source: 'YEAR_CLOSE', sourceId: id }, include: { lines: true } });
        for (const j of journals) {
          await this.ledger.post(tx, {
            organizationId: scope.organizationId,
            campusId: j.campusId,
            entryDate,
            source: 'YEAR_REOPEN',
            sourceId: id,
            memo: `Reopened: ${input.reason}`,
            userId,
            reversalOfId: j.id,
            lines: j.lines.map((l) => ({ accountId: l.accountId, debit: l.credit.toNumber(), credit: l.debit.toNumber() })),
          });
        }
        await this.audit.record({ action: 'REVERSE', module: 'finance', entityType: 'BookClosing', entityId: id, summary: `Reopened the books closed through ${entryDate}: ${input.reason}` }, tx);
        return { id, throughDate: entryDate };
      },
      { timeout: 60_000 },
    );
  }

  /** Income and expense totals not closed yet, per campus (null = organization-level journals). */
  private async open(db: Db, organizationId: string, throughDate: string): Promise<{ campusId: string | null; rows: AccountTotals[] }[]> {
    const accounts = await db.ledgerAccount.findMany({ where: { organizationId, type: { in: ['INCOME', 'EXPENSE'] } }, select: { id: true, code: true, name: true, type: true }, orderBy: { code: 'asc' } });
    const campuses = await db.campus.findMany({ where: { organizationId }, select: { id: true }, orderBy: { name: 'asc' } });
    const out = [];
    for (const campusId of [...campuses.map((c) => c.id), null]) {
      const sums = await db.journalLine.groupBy({ by: ['accountId'], where: { accountId: { in: accounts.map((a) => a.id) }, entry: { organizationId, campusId, entryDate: { lte: toDateOnly(throughDate) } } }, _sum: { debit: true, credit: true } });
      if (!sums.length) continue;
      const by = new Map(sums.map((s) => [s.accountId, s._sum]));
      out.push({ campusId, rows: accounts.map((account) => ({ account, debit: by.get(account.id)?.debit?.toNumber() ?? 0, credit: by.get(account.id)?.credit?.toNumber() ?? 0 })) });
    }
    return out;
  }

  private async assertDate(db: Db, organizationId: string, date: string) {
    if (date >= (await orgToday(this.prisma, organizationId))) throw new BadRequestException('Choose a date in the past.');
    const closed = await this.ledger.closedThrough(db, organizationId);
    if (closed && date <= closed) throw new ConflictException(`The books are already closed through ${closed}.`);
  }
  private assertWholeOrganization(scope: DataScope) {
    if (!scope.organizationWide) throw new ForbiddenException('Closing covers every campus, so it needs accounting approval rights for the whole organization.');
  }
  /** Waits for postings under way and keeps new ones out until this transaction ends. */
  private lock(tx: Db, organizationId: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(${LEDGER_LOCK}::int, hashtext(${organizationId}))`;
  }
}
