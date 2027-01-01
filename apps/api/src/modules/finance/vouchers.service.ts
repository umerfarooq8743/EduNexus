import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  computeVoucherLines,
  fromCents,
  incomeByAccount,
  lateFeeDue,
  periodLabel,
  toCents,
  voucherBalance,
  voucherStatusFor,
  withTransportFare,
  type ConcessionInput as ConcessionCalc,
  type VoucherTotals,
} from '@school/shared';
import type { CancelVoucherInput, GenerateVouchersInput, VoucherListQuery, VoucherPrintQuery } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceBlock } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { ModuleApprovalsService } from '../workflows/module-approvals.service.js';
import { STUDENT_BRIEF, assertCampus, financeCampuses, orgToday, yearOf } from './finance.helpers.js';
import { LedgerService } from './ledger.service.js';
import { transportFares } from '../transport/transport.service.js';
import { activeRefunds } from './refunds.service.js';

const MAX_BATCH = 3000;

export const VOUCHER_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  number: true,
  period: true,
  issueDate: true,
  dueDate: true,
  grossAmount: true,
  concessionAmount: true,
  netAmount: true,
  lateFee: true,
  fineAmount: true,
  paidAmount: true,
  status: true,
  cancelledAt: true,
  cancelReason: true,
  lastReminderAt: true,
  createdAt: true,
  student: { select: STUDENT_BRIEF },
  section: { select: { id: true, name: true } },
  schoolClass: { select: { id: true, name: true } },
} as const satisfies Prisma.FeeVoucherSelect;

/** Vouchers printed in one go; a larger campus prints class by class. */
const PRINT_LIMIT = 500;

type Skip = 'ALREADY_ISSUED' | 'NO_FEE_STRUCTURE' | 'NOTHING_TO_BILL';

@Injectable()
export class VouchersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
    private readonly approvals: ModuleApprovalsService,
  ) {}

  /**
   * Monthly vouchers for every active student in the selection who has a fee structure for their class.
   * Students who already have a live voucher for the month are skipped, so re-running is safe.
   */
  async generate(scope: DataScope, userId: string, input: GenerateVouchersInput) {
    assertCampus(scope, input.campusId);
    const organizationId = scope.organizationId;
    const firstDay = `${input.period}-01`;
    const year = await this.prisma.academicYear.findFirst({
      where: { organizationId, startDate: { lte: toDateOnly(firstDay) }, endDate: { gte: toDateOnly(firstDay) } },
      orderBy: [{ isCurrent: 'desc' }, { startDate: 'desc' }],
      select: { id: true, name: true },
    });
    if (!year) throw new BadRequestException(`No academic year covers ${periodLabel(input.period)}.`);

    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        organizationId,
        campusId: input.campusId,
        academicYearId: year.id,
        status: 'ACTIVE',
        ...(input.classId ? { classId: input.classId } : {}),
        ...(input.sectionId ? { sectionId: input.sectionId } : {}),
        student: { status: 'ACTIVE', deletedAt: null },
      },
      select: { studentId: true, classId: true, sectionId: true, schoolClass: { select: { name: true } } },
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { section: { name: 'asc' } }, { rollNumber: 'asc' }],
    });
    const seen = new Set<string>();
    const roster = enrollments.filter((e) => (seen.has(e.studentId) ? false : (seen.add(e.studentId), true)));
    if (!roster.length) throw new BadRequestException('No active students match this selection.');
    if (roster.length > MAX_BATCH) throw new BadRequestException(`Generate at most ${MAX_BATCH.toLocaleString('en')} vouchers at a time; choose a class.`);
    const studentIds = roster.map((e) => e.studentId);

    const [structures, live, billed, concessions, fares] = await Promise.all([
      this.prisma.feeStructure.findMany({
        where: { organizationId, campusId: input.campusId, academicYearId: year.id, isActive: true, classId: { in: [...new Set(roster.map((e) => e.classId))] } },
        select: {
          id: true,
          classId: true,
          dueDay: true,
          lateFee: true,
          items: { select: { feeHeadId: true, amount: true, frequency: true, feeHead: { select: { name: true, sortOrder: true } } } },
        },
      }),
      this.prisma.feeVoucher.findMany({ where: { studentId: { in: studentIds }, period: input.period, status: { not: 'CANCELLED' } }, select: { studentId: true } }),
      this.prisma.feeVoucherLine.findMany({
        where: { voucher: { studentId: { in: studentIds }, status: { not: 'CANCELLED' } } },
        select: { feeHeadId: true, voucher: { select: { studentId: true, academicYearId: true } } },
      }),
      this.prisma.studentConcession.findMany({
        where: { studentId: { in: studentIds }, academicYearId: year.id, status: 'APPROVED' },
        select: { id: true, studentId: true, feeHeadId: true, type: true, value: true },
        orderBy: { createdAt: 'asc' },
      }),
      transportFares(this.prisma, organizationId, studentIds, input.period),
    ]);
    const structureByClass = new Map(structures.map((s) => [s.classId, s]));
    const issued = new Set(live.map((v) => v.studentId));
    const billedYear = new Map<string, Set<string>>();
    const billedEver = new Map<string, Set<string>>();
    for (const l of billed) {
      const sid = l.voucher.studentId;
      if (!billedEver.has(sid)) billedEver.set(sid, new Set());
      billedEver.get(sid)!.add(l.feeHeadId);
      if (l.voucher.academicYearId === year.id) {
        if (!billedYear.has(sid)) billedYear.set(sid, new Set());
        billedYear.get(sid)!.add(l.feeHeadId);
      }
    }
    const concessionsBy = new Map<string, ConcessionCalc[]>();
    for (const c of concessions) {
      const list = concessionsBy.get(c.studentId) ?? [];
      list.push({ id: c.id, feeHeadId: c.feeHeadId, type: c.type, value: c.value.toNumber() });
      concessionsBy.set(c.studentId, list);
    }

    const skipped: Record<Skip, number> = { ALREADY_ISSUED: 0, NO_FEE_STRUCTURE: 0, NOTHING_TO_BILL: 0 };
    const classesWithoutStructure = new Set<string>();
    const planned: { e: (typeof roster)[number]; s: (typeof structures)[number]; dueDate: string; totals: VoucherTotals }[] = [];
    for (const e of roster) {
      if (issued.has(e.studentId)) {
        skipped.ALREADY_ISSUED++;
        continue;
      }
      const s = structureByClass.get(e.classId);
      if (!s) {
        skipped.NO_FEE_STRUCTURE++;
        classesWithoutStructure.add(e.schoolClass.name);
        continue;
      }
      const items = [...s.items]
        .sort((a, b) => a.feeHead.sortOrder - b.feeHead.sortOrder || a.feeHead.name.localeCompare(b.feeHead.name))
        .map((i) => ({ feeHeadId: i.feeHeadId, feeHeadName: i.feeHead.name, amount: i.amount.toNumber(), frequency: i.frequency }));
      const totals = computeVoucherLines(withTransportFare(items, fares.get(e.studentId)), concessionsBy.get(e.studentId) ?? [], {
        thisYear: billedYear.get(e.studentId) ?? new Set(),
        ever: billedEver.get(e.studentId) ?? new Set(),
      });
      if (!totals.lines.length) {
        skipped.NOTHING_TO_BILL++;
        continue;
      }
      const dueDate = input.dueDate ?? `${input.period}-${String(s.dueDay).padStart(2, '0')}`;
      if (dueDate < input.issueDate) throw new BadRequestException(`The due date (${dueDate}) is before the issue date. Choose a due date.`);
      planned.push({ e, s, dueDate, totals });
    }
    // Each fee head may credit its own income account; heads without one use the fee income account.
    const headIds = [...new Set(planned.flatMap((p) => p.totals.lines.map((l) => l.feeHeadId)))];
    const heads = headIds.length
      ? await this.prisma.feeHead.findMany({ where: { id: { in: headIds }, organizationId }, select: { id: true, name: true, incomeAccountId: true, incomeAccount: { select: { code: true, name: true, isActive: true } } } })
      : [];
    const inactive = heads.find((h) => h.incomeAccount && !h.incomeAccount.isActive);
    if (inactive) throw new BadRequestException(`${inactive.name} is credited to ${inactive.incomeAccount!.code} ${inactive.incomeAccount!.name}, which is inactive. Choose another income account for the fee head.`);
    const incomeOf = new Map(heads.map((h) => [h.id, h.incomeAccountId]));
    const sum = (f: (t: VoucherTotals) => number) => fromCents(planned.reduce((t, p) => t + toCents(f(p.totals)), 0));
    const summary = {
      period: input.period,
      periodLabel: periodLabel(input.period),
      academicYear: year.name,
      students: roster.length,
      toCreate: planned.length,
      skipped,
      classesWithoutStructure: [...classesWithoutStructure].sort(),
      totals: { gross: sum((t) => t.gross), concession: sum((t) => t.concession), net: sum((t) => t.net) },
    };
    if (input.dryRun || !planned.length) return { ...summary, created: 0 };

    let createdIds: string[] = [];
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const numbers = await nextSequenceBlock(tx, organizationId, 'FV', yearOf(firstDay), planned.length);
          const vouchers = await tx.feeVoucher.createManyAndReturn({
            data: planned.map((p, i) => ({
              organizationId,
              campusId: input.campusId,
              academicYearId: year.id,
              studentId: p.e.studentId,
              sectionId: p.e.sectionId,
              classId: p.e.classId,
              structureId: p.s.id,
              number: numbers[i]!,
              period: input.period,
              issueDate: toDateOnly(input.issueDate),
              dueDate: toDateOnly(p.dueDate),
              grossAmount: p.totals.gross,
              concessionAmount: p.totals.concession,
              netAmount: p.totals.net,
              lateFee: p.s.lateFee,
              status: voucherStatusFor({ netAmount: p.totals.net, fineAmount: 0, paidAmount: 0 }),
              createdById: userId,
            })),
            select: { id: true, number: true },
          });
          createdIds = vouchers.map((v) => v.id);
          const idByNumber = new Map(vouchers.map((v) => [v.number, v.id]));
          const acc = await this.ledger.systemAccounts(tx, organizationId);
          const lines = planned.flatMap((p, i) =>
            p.totals.lines.map((l, j) => ({
              voucherId: idByNumber.get(numbers[i]!)!,
              feeHeadId: l.feeHeadId,
              position: j + 1,
              description: l.description,
              amount: l.amount,
              concession: l.concession,
              net: l.net,
              // Kept on the line, so cancelling reverses exactly what was credited even if the head changes later.
              incomeAccountId: incomeOf.get(l.feeHeadId) ?? acc.FEE_INCOME,
            })),
          );
          await tx.feeVoucherLine.createMany({ data: lines });
          // One batch journal: receivable for what is owed, concessions as an expense, income at the gross amount
          // (split per income account).
          await this.ledger.post(tx, {
            organizationId,
            campusId: input.campusId,
            entryDate: input.issueDate,
            source: 'FEE_VOUCHER',
            memo: `Fee vouchers for ${summary.periodLabel}: ${planned.length} issued (${numbers[0]} – ${numbers[numbers.length - 1]})`,
            userId,
            lines: [
              { accountId: acc.FEE_RECEIVABLE, debit: summary.totals.net, credit: 0 },
              { accountId: acc.FEE_CONCESSIONS, debit: summary.totals.concession, credit: 0 },
              ...incomeByAccount(lines, acc.FEE_INCOME).map((c) => ({ accountId: c.accountId, debit: 0, credit: c.amount })),
            ],
          });
          await this.audit.record(
            {
              action: 'GENERATE',
              module: 'fees',
              entityType: 'FeeVoucher',
              campusId: input.campusId,
              summary: `Generated ${planned.length} fee vouchers for ${summary.periodLabel} (${numbers[0]} – ${numbers[numbers.length - 1]})`,
              after: summary,
            },
            tx,
          );
        },
        { timeout: 120_000 },
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Vouchers for this month were being generated at the same time. Run it again to fill any gaps.');
      }
      throw e;
    }
    this.events.fire('Fee vouchers', () => this.events.feeVouchersIssued(createdIds));
    return { ...summary, created: planned.length };
  }

  async list(scope: DataScope, q: VoucherListQuery, today?: string) {
    const now = today ?? (await orgToday(this.prisma, scope.organizationId));
    const where: Prisma.FeeVoucherWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: financeCampuses(scope, q.campusId) } },
        q.classId ? { classId: q.classId } : {},
        q.sectionId ? { sectionId: q.sectionId } : {},
        q.studentId ? { studentId: q.studentId } : {},
        q.period ? { period: q.period } : {},
        q.status ? { status: q.status } : {},
        q.overdue ? { status: { in: ['UNPAID', 'PARTIALLY_PAID'] }, dueDate: { lt: toDateOnly(now) } } : {},
        q.search
          ? {
              OR: [
                { number: { contains: q.search, mode: 'insensitive' } },
                { student: { admissionNumber: { contains: q.search, mode: 'insensitive' } } },
                { student: { firstName: { contains: q.search, mode: 'insensitive' } } },
                { student: { lastName: { contains: q.search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.feeVoucher.findMany({
        where,
        select: VOUCHER_SELECT,
        orderBy: orderByFor(q, ['number', 'period', 'dueDate', 'netAmount', 'createdAt'], [{ period: 'desc' }, { number: 'desc' }]),
        ...pageArgs(q),
      }),
      this.prisma.feeVoucher.count({ where }),
    ]);
    return paginated(present(items.map((v) => withBalance(v, now))), total, q);
  }

  /** Everything needed to print a month's vouchers, in class and name order. Cancelled ones are left out. */
  async forPrint(scope: DataScope, q: VoucherPrintQuery) {
    const where: Prisma.FeeVoucherWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: financeCampuses(scope, q.campusId) },
      period: q.period,
      ...(q.classId ? { classId: q.classId } : {}),
      ...(q.sectionId ? { sectionId: q.sectionId } : {}),
      status: q.unpaid ? { in: ['UNPAID', 'PARTIALLY_PAID'] } : { not: 'CANCELLED' },
    };
    const [today, organization, items, total] = await Promise.all([
      orgToday(this.prisma, scope.organizationId),
      this.prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { name: true, currency: true, logoUrl: true } }),
      this.prisma.feeVoucher.findMany({
        where,
        select: { ...VOUCHER_SELECT, campus: { select: { id: true, name: true, address: true, phone: true, email: true } }, lines: { select: { id: true, position: true, description: true, amount: true, concession: true, net: true }, orderBy: { position: 'asc' } } },
        orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { schoolClass: { name: 'asc' } }, { section: { name: 'asc' } }, { student: { firstName: 'asc' } }, { number: 'asc' }],
        take: PRINT_LIMIT,
      }),
      this.prisma.feeVoucher.count({ where }),
    ]);
    return present({ total, limit: PRINT_LIMIT, items: items.map((v) => ({ ...withBalance(v, today), organization })) });
  }

  async get(scope: DataScope, access: AccessContext, id: string) {
    const v = await this.prisma.feeVoucher.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: {
        ...VOUCHER_SELECT,
        campus: { select: { id: true, name: true, address: true, phone: true, email: true } },
        academicYear: { select: { id: true, name: true } },
        cancelledBy: { select: { firstName: true, lastName: true } },
        lines: { select: { id: true, position: true, description: true, amount: true, concession: true, net: true }, orderBy: { position: 'asc' } },
        payments: {
          select: {
            id: true,
            receiptNumber: true,
            amount: true,
            method: true,
            reference: true,
            paidOn: true,
            note: true,
            reason: true,
            reversalOfId: true,
            createdAt: true,
            receivedBy: { select: { firstName: true, lastName: true } },
            reversal: { select: { id: true, receiptNumber: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
        refunds: { select: { id: true, number: true, amount: true, status: true, reason: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!v) throw new NotFoundException('Voucher not found.');
    const refundable = fromCents(toCents(v.paidAmount.toNumber()) - toCents(await activeRefunds(this.prisma, v.id)));
    // Refunds have their own permission; their existence and amount are hidden without it.
    const refunds = access.hasAtCampus('fee_refunds:view', v.campusId) ? v.refunds : [];
    const [today, org, links] = await Promise.all([
      orgToday(this.prisma, scope.organizationId),
      this.prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { name: true, currency: true, logoUrl: true } }),
      this.approvals.links(this.prisma, 'FEE_REFUND', refunds.map((r) => r.id)),
    ]);
    return present({
      ...withBalance(v, today),
      organization: org,
      refunds: refunds.map((r) => ({ ...r, workflow: links.get(r.id) ?? null })),
      refundable,
      canRefund: refundable > 0 && access.hasAtCampus('fee_refunds:create', v.campusId),
      canReceive: v.status !== 'CANCELLED' && access.hasAtCampus('fee_collection:create', v.campusId),
      canReverse: access.hasAtCampus('finance:approve', v.campusId),
      canCancel: v.status !== 'CANCELLED' && v.paidAmount.toNumber() === 0 && access.hasAtCampus('fees:delete', v.campusId),
    });
  }

  /** Cancelling reverses the voucher's journal; only vouchers with nothing (net) paid can be cancelled. */
  async cancel(scope: DataScope, userId: string, id: string, input: CancelVoucherInput) {
    const v = await this.prisma.feeVoucher.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: {
        id: true,
        number: true,
        campusId: true,
        status: true,
        paidAmount: true,
        grossAmount: true,
        concessionAmount: true,
        netAmount: true,
        fineAmount: true,
        period: true,
        lines: { select: { amount: true, incomeAccountId: true } },
      },
    });
    if (!v) throw new NotFoundException('Voucher not found.');
    if (v.status === 'CANCELLED') throw new ConflictException('This voucher is already cancelled.');
    if (v.paidAmount.toNumber() > 0) throw new ConflictException('Payments have been received on this voucher. Reverse them before cancelling.');
    const today = await orgToday(this.prisma, scope.organizationId);
    return this.prisma.$transaction(async (tx) => {
      const done = await tx.feeVoucher.updateMany({
        where: { id, status: { not: 'CANCELLED' }, paidAmount: 0 },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: userId, cancelReason: input.reason },
      });
      if (!done.count) throw new ConflictException('The voucher changed while you were cancelling it. Reload and try again.');
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      const gross = v.grossAmount.toNumber();
      const fine = v.fineAmount.toNumber();
      if (gross > 0 || fine > 0) {
        await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: v.campusId,
          entryDate: today,
          source: 'FEE_VOUCHER_CANCEL',
          sourceId: v.id,
          memo: `Voucher ${v.number} cancelled: ${input.reason}`,
          userId,
          // Income is debited back to the accounts the lines were credited to (lines from before per-head
          // accounts carry none: they were credited to fee income).
          lines: [
            ...incomeByAccount(v.lines.map((l) => ({ incomeAccountId: l.incomeAccountId, amount: l.amount.toNumber() })), acc.FEE_INCOME).map((d) => ({ accountId: d.accountId, debit: d.amount, credit: 0 })),
            { accountId: acc.LATE_FEE_INCOME, debit: fine, credit: 0 },
            { accountId: acc.FEE_CONCESSIONS, debit: 0, credit: v.concessionAmount.toNumber() },
            { accountId: acc.FEE_RECEIVABLE, debit: 0, credit: fromCents(toCents(v.netAmount.toNumber()) + toCents(fine)) },
          ],
        });
      }
      await this.audit.record(
        { action: 'CANCEL', module: 'fees', entityType: 'FeeVoucher', entityId: id, campusId: v.campusId, summary: `Cancelled voucher ${v.number}: ${input.reason}` },
        tx,
      );
      return { id, status: 'CANCELLED' as const };
    });
  }
}

/** Adds balance, overdue flag and the late fee that applies if paid today. */
export function withBalance<T extends { netAmount: Prisma.Decimal; fineAmount: Prisma.Decimal; paidAmount: Prisma.Decimal; lateFee: Prisma.Decimal; dueDate: Date; status: string }>(v: T, today: string) {
  const amounts = { netAmount: v.netAmount.toNumber(), fineAmount: v.fineAmount.toNumber(), paidAmount: v.paidAmount.toNumber() };
  const live = v.status !== 'CANCELLED';
  const balance = live ? voucherBalance(amounts) : 0;
  const dueDate = fromDateOnly(v.dueDate);
  const lateFeeIfPaidToday = live && balance > 0 ? lateFeeDue({ dueDate, lateFee: v.lateFee.toNumber(), fineAmount: amounts.fineAmount }, today) : 0;
  return { ...v, balance, overdue: live && balance > 0 && dueDate < today, lateFeeIfPaidToday, payableToday: fromCents(toCents(balance) + toCents(lateFeeIfPaidToday)) };
}
