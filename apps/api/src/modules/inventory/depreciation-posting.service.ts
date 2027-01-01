import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { depreciationJournalLines, fromCents, monthDepreciation, monthRange, periodLabel, toCents, type DepreciationRunStatus } from '@school/shared';
import type { DepreciationPostInput, DepreciationRunListQuery, ReverseJournalInput } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { assertCampus, financeCampuses, orgToday } from '../finance/finance.helpers.js';
import { LedgerService } from '../finance/ledger.service.js';
import { depreciable } from './inventory.service.js';

type Db = Prisma.TransactionClient;

/** First key of the advisory lock that keeps two depreciation postings for one organization apart. */
const DEPRECIATION_LOCK = 7302;
const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;
const RUN_SELECT = {
  id: true,
  campusId: true,
  month: true,
  total: true,
  createdAt: true,
  reversedAt: true,
  reverseReason: true,
  campus: { select: { id: true, name: true } },
  journal: { select: { id: true, number: true, entryDate: true } },
  reversalJournal: { select: { id: true, number: true, entryDate: true } },
  postedBy: PERSON,
  reversedBy: PERSON,
  _count: { select: { lines: true } },
} as const satisfies Prisma.AssetDepreciationRunSelect;
type Run = Prisma.AssetDepreciationRunGetPayload<{ select: typeof RUN_SELECT }>;

const view = ({ _count, ...r }: Run) => present({ ...r, status: (r.reversedAt ? 'REVERSED' : 'POSTED') satisfies DepreciationRunStatus, assetCount: _count.lines });
const duplicate = (e: unknown): never => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This month was just posted or reversed by someone else.');
  throw e;
};

/**
 * Posts a month of straight-line depreciation to the books: one journal per campus (debit depreciation, credit
 * accumulated depreciation), with the charge per asset kept on the run so a month is never charged twice. Corrections
 * are reversals; a reversed month can be posted again.
 */
@Injectable()
export class DepreciationPostingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async runs(scope: DataScope, q: DepreciationRunListQuery) {
    const where: Prisma.AssetDepreciationRunWhereInput = { organizationId: scope.organizationId, campusId: { in: financeCampuses(scope, q.campusId) } };
    const [items, total] = await Promise.all([
      this.prisma.assetDepreciationRun.findMany({ where, select: RUN_SELECT, orderBy: [{ month: 'desc' }, { createdAt: 'desc' }], ...pageArgs(q) }),
      this.prisma.assetDepreciationRun.count({ where }),
    ]);
    return paginated(items.map(view), total, q);
  }

  /** What posting would charge, by campus and asset. Campuses already posted for the month are shown but not charged. */
  async preview(scope: DataScope, input: DepreciationPostInput) {
    const campusIds = this.campuses(scope, input.campusId);
    await this.assertMonth(this.prisma, scope.organizationId, input.month);
    return this.charges(this.prisma, scope.organizationId, campusIds, input.month);
  }

  async post(scope: DataScope, userId: string, input: DepreciationPostInput) {
    const campusIds = this.campuses(scope, input.campusId);
    return this.prisma
      .$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DEPRECIATION_LOCK}::int, hashtext(${scope.organizationId}))`;
          await this.assertMonth(tx, scope.organizationId, input.month);
          const c = await this.charges(tx, scope.organizationId, campusIds, input.month);
          const open = c.campuses.filter((p) => !p.posted && p.total > 0);
          const posted = c.campuses.filter((p) => p.posted);
          if (!open.length && posted.length) throw new ConflictException(`Depreciation for ${periodLabel(input.month)} is already posted for ${posted.map((p) => `${p.campus.name} (${p.posted!.journal.number})`).join(', ')}. Reverse that run to post the month again.`);
          if (!open.length) throw new BadRequestException(`No asset has depreciation to charge in ${periodLabel(input.month)}.`);
          const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
          const ids: string[] = [];
          for (const p of open) {
            const id = randomUUID();
            const j = await this.ledger.post(tx, {
              organizationId: scope.organizationId,
              campusId: p.campus.id,
              entryDate: c.to,
              source: 'ASSET_DEPRECIATION',
              sourceId: id,
              memo: `Depreciation for ${periodLabel(input.month)} (${p.rows.length} ${p.rows.length === 1 ? 'asset' : 'assets'})`,
              userId,
              lines: depreciationJournalLines(p.total, { expense: acc.DEPRECIATION_EXPENSE, accumulated: acc.ACCUMULATED_DEPRECIATION }),
            });
            await tx.assetDepreciationRun.create({
              data: { id, organizationId: scope.organizationId, campusId: p.campus.id, month: input.month, total: p.total, journalId: j.id, postedById: userId, lines: { create: p.rows.map((r) => ({ assetId: r.asset.id, amount: r.amount })) } },
            });
            await this.audit.record({ action: 'CREATE', module: 'inventory', entityType: 'AssetDepreciationRun', entityId: id, campusId: p.campus.id, summary: `Posted depreciation for ${periodLabel(input.month)} at ${p.campus.name} as ${j.number} (${p.total.toFixed(2)}, ${p.rows.length} assets)` }, tx);
            ids.push(id);
          }
          return { month: input.month, skipped: posted.map((p) => p.campus), runs: (await tx.assetDepreciationRun.findMany({ where: { id: { in: ids } }, select: RUN_SELECT, orderBy: { campus: { name: 'asc' } } })).map(view) };
        },
        { timeout: 60_000 },
      )
      .catch(duplicate);
  }

  /** Posts the opposite journal and marks the run reversed; the month can then be posted again. */
  async reverse(scope: DataScope, userId: string, id: string, input: ReverseJournalInput) {
    const run = await this.prisma.assetDepreciationRun.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } }, select: { ...RUN_SELECT, journal: { select: { id: true, number: true, entryDate: true, lines: { select: { accountId: true, debit: true, credit: true }, orderBy: { position: 'asc' } } } } } });
    if (!run) throw new NotFoundException('Depreciation run not found.');
    if (run.reversedAt) throw new ConflictException('This run has already been reversed.');
    if (input.entryDate < fromDateOnly(run.journal.entryDate)) throw new BadRequestException('A reversal cannot be dated before the original journal.');
    return this.prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DEPRECIATION_LOCK}::int, hashtext(${scope.organizationId}))`;
        const r = await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: run.campusId,
          entryDate: input.entryDate,
          source: 'ASSET_DEPRECIATION_REVERSAL',
          sourceId: run.id,
          memo: `Reversal of ${run.journal.number}: ${input.reason}`,
          userId,
          reversalOfId: run.journal.id,
          lines: run.journal.lines.map((l) => ({ accountId: l.accountId, debit: l.credit.toNumber(), credit: l.debit.toNumber() })),
        });
        const { count } = await tx.assetDepreciationRun.updateMany({ where: { id, reversedAt: null }, data: { reversedAt: new Date(), reversedById: userId, reversalJournalId: r.id, reverseReason: input.reason } });
        if (!count) throw new ConflictException('This run has already been reversed.');
        await this.audit.record({ action: 'REVERSE', module: 'inventory', entityType: 'AssetDepreciationRun', entityId: id, campusId: run.campusId, summary: `Reversed depreciation for ${periodLabel(run.month)} at ${run.campus.name} (${run.journal.number}) as ${r.number}: ${input.reason}` }, tx);
        return view(await tx.assetDepreciationRun.findUniqueOrThrow({ where: { id }, select: RUN_SELECT }));
      })
      .catch(duplicate);
  }

  /** The chosen campus, or every campus the caller has full access to. */
  private campuses(scope: DataScope, campusId?: string): string[] {
    if (campusId) assertCampus(scope, campusId);
    return financeCampuses(scope, campusId);
  }

  /** A month is posted once it has ended, and never into closed books. */
  private async assertMonth(db: Db, organizationId: string, month: string) {
    const { endDate } = monthRange(month);
    if (endDate >= (await orgToday(this.prisma, organizationId))) throw new BadRequestException(`Depreciation for ${periodLabel(month)} can be posted once the month has ended.`);
    const closed = await this.ledger.closedThrough(db, organizationId);
    if (closed && endDate <= closed) throw new ConflictException(`The books are closed through ${closed}, so depreciation for ${periodLabel(month)} cannot be posted.`);
  }

  /** Each campus's charge for the month, per asset, with the live run when the month is already posted there. */
  private async charges(db: Db, organizationId: string, campusIds: string[], month: string) {
    const { startDate, endDate } = monthRange(month);
    // One after another: inside a transaction the queries share one connection.
    const campuses = await db.campus.findMany({ where: { id: { in: campusIds }, organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const assets = await db.asset.findMany({
      where: { organizationId, campusId: { in: campusIds }, usefulLifeMonths: { not: null }, cost: { not: null }, purchasedOn: { lte: toDateOnly(endDate) }, OR: [{ disposedOn: null }, { disposedOn: { gte: toDateOnly(startDate) } }] },
      select: { id: true, campusId: true, tag: true, name: true, cost: true, salvageValue: true, usefulLifeMonths: true, purchasedOn: true, disposedOn: true },
      orderBy: { tag: 'asc' },
    });
    const runs = await db.assetDepreciationRun.findMany({ where: { organizationId, campusId: { in: campusIds }, month, reversedAt: null }, select: RUN_SELECT });
    const withoutLife = await db.asset.count({ where: { organizationId, campusId: { in: campusIds }, usefulLifeMonths: null, status: { not: 'DISPOSED' } } });
    const byId = new Map(assets.map((a) => [a.id, a]));
    const parts = campuses.map((campus) => {
      const m = monthDepreciation(
        assets.filter((a) => a.campusId === campus.id).map((a) => ({ id: a.id, asset: depreciable(a)! })),
        month,
      );
      const run = runs.find((r) => r.campusId === campus.id);
      return { campus, posted: run ? view(run) : null, total: m.total, rows: m.lines.map(({ id, amount }) => ({ asset: { id, tag: byId.get(id)!.tag, name: byId.get(id)!.name }, amount })) };
    });
    const toPost = parts.filter((p) => !p.posted);
    return { month, from: startDate, to: endDate, withoutLife, campuses: parts, total: fromCents(toPost.reduce((t, p) => t + toCents(p.total), 0)) };
  }
}
