import { Injectable, NotFoundException } from '@nestjs/common';
import { PAYMENT_METHODS, fromCents, toCents } from '@school/shared';
import type { DefaulterQuery, FeeSummaryQuery } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { addDays, fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { STUDENT_BRIEF, financeCampuses, orgToday } from './finance.helpers.js';
import { VOUCHER_SELECT, withBalance } from './vouchers.service.js';

const OPEN = ['UNPAID', 'PARTIALLY_PAID'] as const;
const n = (d: Prisma.Decimal | null | undefined) => d?.toNumber() ?? 0;
const balanceOf = (s: { netAmount: Prisma.Decimal | null; fineAmount: Prisma.Decimal | null; paidAmount: Prisma.Decimal | null }) =>
  fromCents(toCents(n(s.netAmount)) + toCents(n(s.fineAmount)) - toCents(n(s.paidAmount)));

@Injectable()
export class FeeReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Dashboard figures from real vouchers and payments (nothing is estimated). */
  async overview(scope: DataScope, campusId?: string) {
    const campusIds = financeCampuses(scope, campusId);
    const today = await orgToday(this.prisma, scope.organizationId);
    const monthStart = `${today.slice(0, 7)}-01`;
    const from30 = addDays(today, -29);
    const base = { organizationId: scope.organizationId, campusId: { in: campusIds } };
    const [monthPaid, todayPaid, outstanding, overdue, billedMonth, byMethod, daily, pendingConcessions, recent] = await Promise.all([
      this.prisma.feePayment.aggregate({ where: { ...base, paidOn: { gte: toDateOnly(monthStart), lte: toDateOnly(today) } }, _sum: { amount: true } }),
      this.prisma.feePayment.aggregate({ where: { ...base, paidOn: toDateOnly(today) }, _sum: { amount: true } }),
      this.prisma.feeVoucher.aggregate({ where: { ...base, status: { in: [...OPEN] } }, _sum: { netAmount: true, fineAmount: true, paidAmount: true }, _count: { _all: true } }),
      this.prisma.feeVoucher.aggregate({
        where: { ...base, status: { in: [...OPEN] }, dueDate: { lt: toDateOnly(today) } },
        _sum: { netAmount: true, fineAmount: true, paidAmount: true },
        _count: { _all: true },
      }),
      this.prisma.feeVoucher.aggregate({ where: { ...base, period: today.slice(0, 7), status: { not: 'CANCELLED' } }, _sum: { netAmount: true, fineAmount: true, paidAmount: true }, _count: { _all: true } }),
      this.prisma.feePayment.groupBy({ by: ['method'], where: { ...base, paidOn: { gte: toDateOnly(monthStart), lte: toDateOnly(today) } }, _sum: { amount: true } }),
      this.prisma.feePayment.groupBy({ by: ['paidOn'], where: { ...base, paidOn: { gte: toDateOnly(from30), lte: toDateOnly(today) } }, _sum: { amount: true } }),
      this.prisma.studentConcession.count({ where: { ...base, status: 'PENDING' } }),
      this.prisma.feePayment.findMany({
        where: base,
        select: { id: true, receiptNumber: true, amount: true, method: true, paidOn: true, reversalOfId: true, student: { select: STUDENT_BRIEF }, voucher: { select: { id: true, number: true } } },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);
    const dayTotals = new Map(daily.map((d) => [fromDateOnly(d.paidOn), n(d._sum.amount)]));
    const billed = n(billedMonth._sum.netAmount) + n(billedMonth._sum.fineAmount);
    const methodTotals = new Map(byMethod.map((m) => [m.method, n(m._sum.amount)]));
    return present({
      today,
      period: today.slice(0, 7),
      collectedToday: n(todayPaid._sum.amount),
      collectedThisMonth: n(monthPaid._sum.amount),
      outstanding: balanceOf(outstanding._sum),
      openVouchers: outstanding._count._all,
      overdue: balanceOf(overdue._sum),
      overdueVouchers: overdue._count._all,
      thisMonth: {
        vouchers: billedMonth._count._all,
        billed: fromCents(toCents(billed)),
        collected: n(billedMonth._sum.paidAmount),
        collectionRate: billed > 0 ? Math.round((n(billedMonth._sum.paidAmount) / billed) * 1000) / 10 : null,
      },
      byMethod: PAYMENT_METHODS.map((m) => ({ method: m, amount: methodTotals.get(m) ?? 0 })).filter((m) => m.amount !== 0),
      daily: Array.from({ length: 30 }, (_, i) => {
        const date = addDays(from30, i);
        return { date, amount: dayTotals.get(date) ?? 0 };
      }),
      pendingConcessions,
      recentPayments: recent,
    });
  }

  /** Students with overdue balances (due date passed, not fully paid), largest first. */
  async defaulters(scope: DataScope, q: DefaulterQuery) {
    const today = await orgToday(this.prisma, scope.organizationId);
    const where: Prisma.FeeVoucherWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: financeCampuses(scope, q.campusId) },
      status: { in: [...OPEN] },
      dueDate: { lt: toDateOnly(today) },
      ...(q.classId ? { classId: q.classId } : {}),
      ...(q.sectionId ? { sectionId: q.sectionId } : {}),
      ...(q.search
        ? {
            student: {
              OR: [
                { admissionNumber: { contains: q.search, mode: 'insensitive' } },
                { firstName: { contains: q.search, mode: 'insensitive' } },
                { lastName: { contains: q.search, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };
    const groups = await this.prisma.feeVoucher.groupBy({
      by: ['studentId'],
      where,
      _sum: { netAmount: true, fineAmount: true, paidAmount: true },
      _min: { dueDate: true },
      _count: { _all: true },
    });
    const rows = groups
      .map((g) => ({ studentId: g.studentId, balance: balanceOf(g._sum), vouchers: g._count._all, oldestDue: g._min.dueDate ? fromDateOnly(g._min.dueDate) : null }))
      .filter((r) => r.balance > 0 && (q.minAmount === undefined || r.balance >= q.minAmount))
      .sort((a, b) => b.balance - a.balance || (a.oldestDue ?? '').localeCompare(b.oldestDue ?? ''));
    const total = rows.length;
    const page = rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
    const students = await this.prisma.student.findMany({
      where: { id: { in: page.map((r) => r.studentId) } },
      select: {
        ...STUDENT_BRIEF,
        phone: true,
        enrollments: { where: { status: 'ACTIVE' }, select: { section: { select: { name: true } }, schoolClass: { select: { name: true } } }, take: 1 },
        guardians: { where: { isPrimary: true }, select: { guardian: { select: { firstName: true, lastName: true, phone: true } } }, take: 1 },
      },
    });
    const by = new Map(students.map((s) => [s.id, s]));
    const items = page.map((r) => {
      const s = by.get(r.studentId)!;
      const e = s.enrollments[0];
      const g = s.guardians[0]?.guardian;
      return {
        id: r.studentId,
        ...r,
        daysOverdue: r.oldestDue ? Math.round((Date.parse(today) - Date.parse(r.oldestDue)) / 86_400_000) : 0,
        student: { id: s.id, admissionNumber: s.admissionNumber, firstName: s.firstName, lastName: s.lastName },
        className: e?.schoolClass.name ?? null,
        sectionName: e?.section.name ?? null,
        guardian: g ? { name: `${g.firstName} ${g.lastName}`, phone: g.phone } : null,
      };
    });
    return {
      items,
      total,
      page: q.page,
      pageSize: q.pageSize,
      totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
      totalOverdue: fromCents(rows.reduce((t, r) => t + toCents(r.balance), 0)),
      asOf: today,
    };
  }

  /** Collections between two dates: by day, by method and by cashier (reversals net off). */
  async collections(scope: DataScope, q: FeeSummaryQuery) {
    const where: Prisma.FeePaymentWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: financeCampuses(scope, q.campusId) },
      paidOn: { gte: toDateOnly(q.from), lte: toDateOnly(q.to) },
    };
    const [byDay, byMethod, byUser, totals, reversals] = await Promise.all([
      this.prisma.feePayment.groupBy({ by: ['paidOn'], where, _sum: { amount: true }, _count: { _all: true }, orderBy: { paidOn: 'asc' } }),
      this.prisma.feePayment.groupBy({ by: ['method'], where, _sum: { amount: true }, _count: { _all: true } }),
      this.prisma.feePayment.groupBy({ by: ['receivedById'], where, _sum: { amount: true }, _count: { _all: true } }),
      this.prisma.feePayment.aggregate({ where, _sum: { amount: true }, _count: { _all: true } }),
      this.prisma.feePayment.aggregate({ where: { ...where, reversalOfId: { not: null } }, _sum: { amount: true }, _count: { _all: true } }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: byUser.map((u) => u.receivedById) } }, select: { id: true, firstName: true, lastName: true } });
    const userBy = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
    return {
      from: q.from,
      to: q.to,
      total: n(totals._sum.amount),
      receipts: totals._count._all - reversals._count._all,
      reversals: { count: reversals._count._all, amount: -n(reversals._sum.amount) },
      byDay: byDay.map((d) => ({ date: fromDateOnly(d.paidOn), amount: n(d._sum.amount), count: d._count._all })),
      byMethod: byMethod.map((m) => ({ method: m.method, amount: n(m._sum.amount), count: m._count._all })).sort((a, b) => b.amount - a.amount),
      byCashier: byUser.map((u) => ({ userId: u.receivedById, name: userBy.get(u.receivedById) ?? '—', amount: n(u._sum.amount), count: u._count._all })).sort((a, b) => b.amount - a.amount),
    };
  }

  /** One student's fee account: every voucher and payment, with the running totals. */
  async studentLedger(scope: DataScope, studentId: string) {
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: STUDENT_BRIEF,
    });
    if (!student) throw new NotFoundException('Student not found.');
    const today = await orgToday(this.prisma, scope.organizationId);
    const [vouchers, payments, concessions] = await Promise.all([
      this.prisma.feeVoucher.findMany({ where: { studentId, organizationId: scope.organizationId }, select: VOUCHER_SELECT, orderBy: [{ period: 'desc' }, { createdAt: 'desc' }] }),
      this.prisma.feePayment.findMany({
        where: { studentId, organizationId: scope.organizationId },
        select: { id: true, receiptNumber: true, amount: true, method: true, paidOn: true, reversalOfId: true, reason: true, voucher: { select: { id: true, number: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.studentConcession.findMany({
        where: { studentId, organizationId: scope.organizationId },
        select: { id: true, type: true, value: true, status: true, reason: true, feeHead: { select: { name: true } }, academicYear: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const rows = vouchers.map((v) => withBalance(v, today));
    const live = rows.filter((v) => v.status !== 'CANCELLED');
    const sumOf = (f: (v: (typeof live)[number]) => number) => fromCents(live.reduce((t, v) => t + toCents(f(v)), 0));
    return present({
      student,
      totals: {
        billed: sumOf((v) => v.netAmount.toNumber() + v.fineAmount.toNumber()),
        paid: sumOf((v) => v.paidAmount.toNumber()),
        balance: sumOf((v) => v.balance),
        overdue: sumOf((v) => (v.overdue ? v.balance : 0)),
      },
      vouchers: rows,
      payments,
      concessions,
    });
  }
}
