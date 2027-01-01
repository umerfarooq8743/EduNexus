import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  accountForMethod,
  bonusLineName,
  computePayslip,
  csvCell,
  employeeName,
  encashmentLineName,
  encashmentPay,
  fromCents,
  monthRange,
  periodLabel,
  toCents,
  unpaidPart,
  type PayslipExtra,
  type StaffAttendanceStatus,
} from '@school/shared';
import type {
  ListQuery,
  PayComponentInput,
  PayrollExportInput,
  PayrollListQuery,
  PayrollPayInput,
  PayrollReverseInput,
  PayrollRunInput,
  SalaryInput,
  UpdatePayComponentInput,
} from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { orgToday } from '../finance/finance.helpers.js';
import { LedgerService } from '../finance/ledger.service.js';
import { bonusesFor } from './bonuses.service.js';
import { encashmentsDue, lockEncashmentsOfRun } from './encashment.service.js';
import { EMPLOYEE_BRIEF, assertHrCampus, employedRange, hrCampuses, loadCalendar, workingDatesIn } from './hr.helpers.js';
import { LeaveService } from './leave.service.js';
import { lockLoansOfRun, loansDue } from './loans.service.js';
import { payrollSettings, taxSlabsFor } from './payroll-setup.service.js';

type Tx = Prisma.TransactionClient;

const RUN_SELECT = {
  id: true,
  campusId: true,
  number: true,
  period: true,
  status: true,
  workingDays: true,
  employeeCount: true,
  grossTotal: true,
  unpaidTotal: true,
  deductionTotal: true,
  netTotal: true,
  note: true,
  calculatedAt: true,
  finalizedAt: true,
  paidAt: true,
  paidOn: true,
  paymentMethod: true,
  paymentReference: true,
  reversedAt: true,
  reverseReason: true,
  createdAt: true,
  createdById: true,
  campus: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  finalizedBy: { select: { id: true, firstName: true, lastName: true } },
  paidBy: { select: { id: true, firstName: true, lastName: true } },
  reversedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.PayrollRunSelect;

const PAYSLIP_SELECT = {
  id: true,
  employeeId: true,
  employeeName: true,
  designation: true,
  department: true,
  workingDays: true,
  payableDays: true,
  unpaidDays: true,
  basicSalary: true,
  grossPay: true,
  unpaidDeduction: true,
  totalDeductions: true,
  netPay: true,
  paymentMethod: true,
  bankName: true,
  accountNumber: true,
  employee: { select: { id: true, employeeNumber: true, userId: true } },
  lines: { select: { position: true, name: true, type: true, amount: true }, orderBy: { position: 'asc' } },
} as const satisfies Prisma.PayslipSelect;

const PAYSLIP_PRINT_SELECT = {
  ...PAYSLIP_SELECT,
  createdAt: true,
  run: { select: { id: true, number: true, period: true, status: true, paidOn: true, finalizedAt: true } },
  campus: { select: { name: true, address: true, phone: true } },
  employee: { select: { id: true, employeeNumber: true, userId: true, joinDate: true } },
} as const satisfies Prisma.PayslipSelect;

interface ComputedPayslip {
  employeeId: string;
  salaryId: string;
  employeeName: string;
  designation: string | null;
  department: string | null;
  workingDays: number;
  payableDays: number;
  unpaidDays: number;
  basicSalary: number;
  grossPay: number;
  unpaidDeduction: number;
  totalDeductions: number;
  netPay: number;
  paymentMethod: Prisma.PayslipCreateManyInput['paymentMethod'];
  bankName: string | null;
  accountNumber: string | null;
  lines: { name: string; type: 'EARNING' | 'DEDUCTION'; amount: number }[];
  loanDeductions: { loanId: string; amount: number }[];
  /** Leave encashments this payslip pays. */
  encashments: { encashmentId: string; amount: number }[];
}

/**
 * What an approver signs off: every payslip's lines and the encashments it pays. Finalizing compares this for the
 * draft as stored and as calculated now, so a bonus swapped for another of the same amount is noticed too.
 */
function payslipFingerprint(slips: { employeeId: string; lines: { name: string; type: string; amount: number }[]; encashments: string[] }[]): string {
  return JSON.stringify(
    slips
      .map((p) => [p.employeeId, p.lines.map((l) => `${l.type}|${l.name}|${toCents(l.amount)}`), [...p.encashments].sort()] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
  );
}

/** Masks all but the last four characters of a bank account number. */
const maskAccount = (n: string | null) => (n && n.length > 4 ? `${'•'.repeat(Math.min(8, n.length - 4))}${n.slice(-4)}` : n);

@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
    private readonly events: NotificationEvents,
  ) {}

  // ── Pay components (organization-wide) ─────────────────────────────────────

  async listComponents(scope: DataScope, q: ListQuery) {
    const where: Prisma.PayComponentWhereInput = {
      organizationId: scope.organizationId,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.payComponent.findMany({ where, orderBy: orderByFor(q, ['name', 'code', 'type', 'sortOrder'], [{ type: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }]), ...pageArgs(q) }),
      this.prisma.payComponent.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async createComponent(scope: DataScope, input: PayComponentInput) {
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.payComponent.create({ data: { organizationId: scope.organizationId, ...input } });
      await this.audit.record({ action: 'CREATE', module: 'payroll', entityType: 'PayComponent', entityId: c.id, summary: `Created pay component ${c.name} (${c.code})`, after: c }, tx);
      return c;
    });
  }

  async updateComponent(scope: DataScope, id: string, input: UpdatePayComponentInput) {
    const before = await this.prisma.payComponent.findFirst({ where: { id, organizationId: scope.organizationId }, include: { _count: { select: { salaryItems: true } } } });
    if (!before) throw new NotFoundException('Pay component not found.');
    if ((input.isIncomeTax ?? before.isIncomeTax) && (input.type ?? before.type) !== 'DEDUCTION') throw new BadRequestException('Only a deduction can be income tax.');
    if (input.type && input.type !== before.type && before._count.salaryItems) throw new ConflictException('This component is used in salaries, so it cannot switch between allowance and deduction.');
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.payComponent.update({ where: { id }, data: input });
      await this.audit.record({ action: 'UPDATE', module: 'payroll', entityType: 'PayComponent', entityId: id, summary: `Updated pay component ${c.name}`, after: c }, tx);
      return c;
    });
  }

  async removeComponent(scope: DataScope, id: string) {
    const c = await this.prisma.payComponent.findFirst({ where: { id, organizationId: scope.organizationId }, include: { _count: { select: { salaryItems: true } } } });
    if (!c) throw new NotFoundException('Pay component not found.');
    if (c._count.salaryItems) throw new ConflictException('This component is used in salaries. Deactivate it instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.payComponent.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'payroll', entityType: 'PayComponent', entityId: id, summary: `Deleted pay component ${c.name}` }, tx);
    });
  }

  // ── Salaries (history per employee) ────────────────────────────────────────

  private async employeeIn(scope: DataScope, employeeId: string) {
    const e = await this.prisma.employee.findFirst({ where: { id: employeeId, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } } });
    if (!e) throw new NotFoundException('Employee not found.');
    return e;
  }

  async listSalaries(scope: DataScope, employeeId: string) {
    await this.employeeIn(scope, employeeId);
    const rows = await this.prisma.employeeSalary.findMany({
      where: { employeeId },
      orderBy: { effectiveFrom: 'desc' },
      include: {
        items: { include: { component: { select: { id: true, name: true, code: true, type: true, sortOrder: true } } } },
        createdBy: { select: { firstName: true, lastName: true } },
        _count: { select: { payslips: true } },
      },
    });
    const today = await orgToday(this.prisma, scope.organizationId);
    let currentFound = false;
    return present(
      rows.map(({ _count, items, ...s }) => {
        const earnings = items.filter((i) => i.component.type === 'EARNING').reduce((a, i) => a + toCents(i.amount.toString()), 0);
        const deductions = items.filter((i) => i.component.type === 'DEDUCTION').reduce((a, i) => a + toCents(i.amount.toString()), 0);
        const gross = toCents(s.basicSalary.toString()) + earnings;
        const isCurrent = !currentFound && fromDateOnly(s.effectiveFrom) <= today;
        if (isCurrent) currentFound = true;
        return {
          ...s,
          items: items.sort((a, b) => a.component.sortOrder - b.component.sortOrder),
          gross: fromCents(gross),
          fixedDeductions: fromCents(deductions),
          net: fromCents(gross - deductions),
          isCurrent,
          used: _count.payslips > 0,
        };
      }),
    );
  }

  async addSalary(scope: DataScope, user: AuthenticatedUser, employeeId: string, input: SalaryInput) {
    const e = await this.employeeIn(scope, employeeId);
    if (input.effectiveFrom < fromDateOnly(e.joinDate)) throw new BadRequestException('A salary cannot start before the joining date.');
    const ids = input.items.map((i) => i.componentId);
    const components = await this.prisma.payComponent.findMany({ where: { id: { in: ids }, organizationId: scope.organizationId, isActive: true }, select: { id: true } });
    if (components.length !== new Set(ids).size) throw new BadRequestException('Choose active pay components.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const s = await tx.employeeSalary.create({
          data: {
            organizationId: scope.organizationId,
            employeeId,
            effectiveFrom: toDateOnly(input.effectiveFrom),
            basicSalary: input.basicSalary,
            paymentMethod: input.paymentMethod,
            bankName: input.bankName,
            accountTitle: input.accountTitle,
            accountNumber: input.accountNumber,
            note: input.note,
            createdById: user.id,
            items: { create: input.items.map((i) => ({ componentId: i.componentId, amount: i.amount })) },
          },
        });
        // Amounts and bank details are deliberately not copied into the audit log.
        await this.audit.record(
          { action: 'CREATE', module: 'payroll', entityType: 'EmployeeSalary', entityId: s.id, campusId: e.campusId, summary: `Added a salary revision for ${employeeName(e)} effective ${input.effectiveFrom}` },
          tx,
        );
        return present(s);
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('There is already a salary revision starting on that date.');
      throw err;
    }
  }

  async removeSalary(scope: DataScope, employeeId: string, salaryId: string) {
    const e = await this.employeeIn(scope, employeeId);
    const s = await this.prisma.employeeSalary.findFirst({ where: { id: salaryId, employeeId }, include: { _count: { select: { payslips: true } } } });
    if (!s) throw new NotFoundException('Salary revision not found.');
    if (s._count.payslips) throw new ConflictException('This salary was used in a payroll run, so it is part of the pay history. Add a new revision instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeSalary.delete({ where: { id: salaryId } });
      await this.audit.record(
        { action: 'DELETE', module: 'payroll', entityType: 'EmployeeSalary', entityId: salaryId, campusId: e.campusId, summary: `Deleted an unused salary revision for ${employeeName(e)} (effective ${fromDateOnly(s.effectiveFrom)})` },
        tx,
      );
    });
  }

  // ── Payroll calculation ────────────────────────────────────────────────────

  /**
   * Payslips for every employee on a campus roll during the month (not suspended), from their salary in force at
   * month end, the working calendar, attendance, approved leave and overtime, leave encashments and bonuses, the
   * tax table and loans.
   */
  private async compute(tx: Tx, organizationId: string, campusId: string, period: string) {
    const range = monthRange(period);
    const cal = await loadCalendar(tx, organizationId, campusId, range);
    const working = workingDatesIn(range, cal);
    const employees = await tx.employee.findMany({
      where: {
        organizationId,
        campusId,
        status: { not: 'SUSPENDED' },
        joinDate: { lte: toDateOnly(range.endDate) },
        OR: [{ leftOn: null }, { leftOn: { gte: toDateOnly(range.startDate) } }],
      },
      select: { id: true, employeeNumber: true, firstName: true, lastName: true, joinDate: true, leftOn: true, designation: { select: { name: true } }, department: { select: { name: true } } },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    const ids = employees.map((e) => e.id);
    const [salaries, attendance, leaveOf, overtime, settings, taxSlabs, loans, encashments, bonuses] = await Promise.all([
      tx.employeeSalary.findMany({
        where: { employeeId: { in: ids }, effectiveFrom: { lte: toDateOnly(range.endDate) } },
        orderBy: { effectiveFrom: 'desc' },
        include: { items: { include: { component: { select: { name: true, type: true, sortOrder: true, isTaxable: true, isIncomeTax: true } } } } },
      }),
      tx.staffAttendance.findMany({
        where: { employeeId: { in: ids }, date: { gte: toDateOnly(range.startDate), lte: toDateOnly(range.endDate) } },
        select: { employeeId: true, date: true, status: true },
      }),
      LeaveService.payrollLeave(tx, ids, period),
      tx.overtimeEntry.groupBy({ by: ['employeeId'], where: { employeeId: { in: ids }, status: 'APPROVED', date: { gte: toDateOnly(range.startDate), lte: toDateOnly(range.endDate) } }, _sum: { hours: true } }),
      payrollSettings(tx, organizationId),
      taxSlabsFor(tx, organizationId, range.endDate),
      loansDue(tx, ids, period),
      encashmentsDue(tx, ids, period),
      bonusesFor(tx, ids, period),
    ]);
    const salaryOf = new Map<string, (typeof salaries)[number]>();
    for (const s of salaries) if (!salaryOf.has(s.employeeId)) salaryOf.set(s.employeeId, s);
    const marks = new Map<string, Map<string, StaffAttendanceStatus>>();
    for (const a of attendance) {
      if (!marks.has(a.employeeId)) marks.set(a.employeeId, new Map());
      marks.get(a.employeeId)!.set(fromDateOnly(a.date), a.status);
    }

    const payslips: ComputedPayslip[] = [];
    const missingSalary: { id: string; employeeNumber: string; name: string }[] = [];
    for (const e of employees) {
      const salary = salaryOf.get(e.id);
      if (!salary) {
        missingSalary.push({ id: e.id, employeeNumber: e.employeeNumber, name: employeeName(e) });
        continue;
      }
      const employed = employedRange(e, range);
      const payDates = working.filter((d) => employed && d >= employed.startDate && d <= employed.endDate);
      const leave = leaveOf.get(e.id) ?? [];
      const m = marks.get(e.id);
      const unpaidDays = payDates.reduce((sum, d) => sum + unpaidPart(m?.get(d), leave.find((l) => l.startDate <= d && d <= l.endDate)), 0);
      const items = [...salary.items]
        .sort((a, b) => a.component.sortOrder - b.component.sortOrder)
        .map((i) => ({ name: i.component.name, type: i.component.type, amount: Number(i.amount), isTaxable: i.component.isTaxable, isIncomeTax: i.component.isIncomeTax }));
      // Encashed leave: basic ÷ the month's working days × days. Bonuses as entered. Both are taxed like overtime.
      const cashed = (encashments.get(e.id) ?? []).map((x) => ({ ...x, amount: encashmentPay({ basic: Number(salary.basicSalary), workingDays: working.length, days: x.days }) })).filter((x) => x.amount > 0);
      const extras: PayslipExtra[] = [
        ...cashed.map((x) => ({ name: encashmentLineName(x.leaveType, x.days), amount: x.amount, isTaxable: true })),
        ...(bonuses.get(e.id) ?? []).map((b) => ({ name: bonusLineName(b.reason), amount: b.amount, isTaxable: b.isTaxable })),
      ];
      const r = computePayslip({
        basic: Number(salary.basicSalary),
        items,
        workingDays: working.length,
        payableDays: payDates.length,
        unpaidDays,
        overtime: { hours: Number(overtime.find((o) => o.employeeId === e.id)?._sum.hours ?? 0), ...settings },
        extras,
        taxSlabs,
        loans: loans.get(e.id),
      });
      payslips.push({
        employeeId: e.id,
        salaryId: salary.id,
        employeeName: employeeName(e),
        designation: e.designation?.name ?? null,
        department: e.department?.name ?? null,
        workingDays: working.length,
        payableDays: payDates.length,
        unpaidDays,
        basicSalary: Number(salary.basicSalary),
        grossPay: r.gross,
        unpaidDeduction: r.unpaidDeduction,
        totalDeductions: r.deductions,
        netPay: r.net,
        paymentMethod: salary.paymentMethod,
        bankName: salary.bankName,
        accountNumber: salary.accountNumber,
        lines: r.lines,
        loanDeductions: r.loanDeductions,
        encashments: cashed.map((x) => ({ encashmentId: x.id, amount: x.amount })),
      });
    }
    const sum = (f: (p: ComputedPayslip) => number) => fromCents(payslips.reduce((a, p) => a + toCents(f(p)), 0));
    return {
      workingDays: working.length,
      payslips,
      missingSalary,
      totals: { grossTotal: sum((p) => p.grossPay), unpaidTotal: sum((p) => p.unpaidDeduction), deductionTotal: sum((p) => p.totalDeductions), netTotal: sum((p) => p.netPay) },
    };
  }

  private async writePayslips(tx: Tx, organizationId: string, campusId: string, runId: string, payslips: ComputedPayslip[]) {
    for (const { lines, loanDeductions, encashments, ...p } of payslips) {
      await tx.payslip.create({
        data: {
          organizationId,
          campusId,
          runId,
          ...p,
          lines: { create: lines.map((l, position) => ({ position, name: l.name, type: l.type, amount: l.amount })) },
          loanRepayments: { create: loanDeductions },
          encashmentPayments: { create: encashments },
        },
      });
    }
  }

  // ── Runs ───────────────────────────────────────────────────────────────────

  async listRuns(scope: DataScope, q: PayrollListQuery) {
    const where: Prisma.PayrollRunWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: hrCampuses(scope, q.campusId) },
      ...(q.period ? { period: q.period } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { number: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.payrollRun.findMany({ where, select: RUN_SELECT, orderBy: orderByFor(q, ['period', 'number', 'createdAt', 'netTotal'], [{ period: 'desc' }, { createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.payrollRun.count({ where }),
    ]);
    return paginated(present(items), total, q);
  }

  private async findRun(scope: DataScope, id: string) {
    const run = await this.prisma.payrollRun.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } }, select: RUN_SELECT });
    if (!run) throw new NotFoundException('Payroll run not found.');
    return run;
  }

  async getRun(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string) {
    const run = await this.findRun(scope, id);
    const payslips = await this.prisma.payslip.findMany({ where: { runId: id }, select: PAYSLIP_SELECT, orderBy: { employeeName: 'asc' } });
    const missingSalary = run.status === 'DRAFT' ? (await this.compute(this.prisma, scope.organizationId, run.campusId, run.period)).missingSalary : [];
    const at = (p: Parameters<AccessContext['hasAtCampus']>[0]) => access.hasAtCampus(p, run.campusId);
    return present({
      ...run,
      periodLabel: periodLabel(run.period),
      payslips: payslips.map((p) => ({ ...p, accountNumber: maskAccount(p.accountNumber) })),
      missingSalary,
      canRecalculate: run.status === 'DRAFT' && at('payroll:edit'),
      canDelete: run.status === 'DRAFT' && at('payroll:edit'),
      canFinalize: run.status === 'DRAFT' && at('payroll:approve') && run.createdById !== user.id && run.employeeCount > 0,
      finalizeBlockedReason:
        run.status === 'DRAFT' && at('payroll:approve') && run.createdById === user.id ? 'Someone other than the person who prepared this payroll must finalize it.' : null,
      canPay: run.status === 'FINALIZED' && at('payroll:approve'),
      canReverse: run.status === 'FINALIZED' && at('payroll:approve'),
      canExport: (run.status === 'FINALIZED' || run.status === 'PAID') && at('payroll:export'),
    });
  }

  async createRun(scope: DataScope, user: AuthenticatedUser, input: PayrollRunInput) {
    assertHrCampus(scope, input.campusId);
    const today = await orgToday(this.prisma, scope.organizationId);
    if (input.period > today.slice(0, 7)) throw new BadRequestException('Payroll cannot be run for a future month.');
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.payrollRun.findFirst({ where: { campusId: input.campusId, period: input.period, status: { not: 'REVERSED' } }, select: { number: true } });
          if (existing) throw new ConflictException(`Payroll ${existing.number} already exists for ${periodLabel(input.period)}.`);
          const c = await this.compute(tx, scope.organizationId, input.campusId, input.period);
          if (c.payslips.length === 0) {
            throw new BadRequestException(c.missingSalary.length ? `No employee on this campus has a salary yet (${c.missingSalary.length} without one).` : 'No employees are on this campus roll for that month.');
          }
          const number = await nextSequenceNumber(tx, scope.organizationId, 'PR', Number(input.period.slice(0, 4)));
          const run = await tx.payrollRun.create({
            data: { organizationId: scope.organizationId, campusId: input.campusId, number, period: input.period, workingDays: c.workingDays, employeeCount: c.payslips.length, ...c.totals, note: input.note, createdById: user.id },
          });
          await this.writePayslips(tx, scope.organizationId, input.campusId, run.id, c.payslips);
          await this.audit.record(
            { action: 'GENERATE', module: 'payroll', entityType: 'PayrollRun', entityId: run.id, campusId: run.campusId, summary: `Prepared payroll ${number} for ${periodLabel(input.period)}: ${c.payslips.length} employees` },
            tx,
          );
          return present({ ...run, missingSalary: c.missingSalary });
        },
        { timeout: 60_000 },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('A payroll run for this campus and month already exists.');
      throw err;
    }
  }

  async recalculate(scope: DataScope, id: string) {
    const run = await this.findRun(scope, id);
    if (run.status !== 'DRAFT') throw new ConflictException('Only draft payroll runs can be recalculated.');
    return this.prisma.$transaction(
      async (tx) => {
        const c = await this.compute(tx, scope.organizationId, run.campusId, run.period);
        if (c.payslips.length === 0) throw new BadRequestException('No employee on this campus has a salary for that month.');
        const res = await tx.payrollRun.updateMany({
          where: { id, status: 'DRAFT' },
          data: { workingDays: c.workingDays, employeeCount: c.payslips.length, ...c.totals, calculatedAt: new Date() },
        });
        if (res.count === 0) throw new ConflictException('This payroll run is no longer a draft.');
        await tx.payslip.deleteMany({ where: { runId: id } });
        await this.writePayslips(tx, scope.organizationId, run.campusId, id, c.payslips);
        await this.audit.record({ action: 'UPDATE', module: 'payroll', entityType: 'PayrollRun', entityId: id, campusId: run.campusId, summary: `Recalculated payroll ${run.number}: ${c.payslips.length} employees` }, tx);
        return present({ ...(await tx.payrollRun.findUniqueOrThrow({ where: { id }, select: RUN_SELECT })), missingSalary: c.missingSalary });
      },
      { timeout: 60_000 },
    );
  }

  async removeRun(scope: DataScope, id: string) {
    const run = await this.findRun(scope, id);
    if (run.status !== 'DRAFT') throw new ConflictException('Only draft payroll runs can be deleted. Reverse a finalized run instead.');
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.payrollRun.deleteMany({ where: { id, status: 'DRAFT' } });
      if (res.count === 0) throw new ConflictException('This payroll run is no longer a draft.');
      await this.audit.record({ action: 'DELETE', module: 'payroll', entityType: 'PayrollRun', entityId: id, campusId: run.campusId, summary: `Deleted draft payroll ${run.number}` }, tx);
    });
  }

  /** Last day of the period, or today if the month isn't over yet. */
  private async postingDate(organizationId: string, period: string) {
    const today = await orgToday(this.prisma, organizationId);
    const end = monthRange(period).endDate;
    return end < today ? end : today;
  }

  async finalize(scope: DataScope, user: AuthenticatedUser, id: string) {
    const run = await this.findRun(scope, id);
    if (run.status !== 'DRAFT') throw new ConflictException('This payroll run is already finalized.');
    if (run.createdById === user.id) throw new ForbiddenException('Someone other than the person who prepared this payroll must finalize it.');
    const entryDate = await this.postingDate(scope.organizationId, run.period);
    const done = await this.prisma.$transaction(
      async (tx) => {
        // Money paid back directly at this moment must not be deducted again, and an encashment being cancelled
        // must not be paid.
        await lockLoansOfRun(tx, id);
        await lockEncashmentsOfRun(tx, id);
        // The approver signs off on the figures they reviewed: if attendance, leave, salaries, encashments or bonuses
        // changed since the draft was calculated, the payslips differ and the draft must be recalculated and reviewed.
        const c = await this.compute(tx, scope.organizationId, run.campusId, run.period);
        const stored = await tx.payslip.findMany({
          where: { runId: id },
          select: { employeeId: true, lines: { select: { name: true, type: true, amount: true }, orderBy: { position: 'asc' } }, encashmentPayments: { select: { encashmentId: true } } },
        });
        const same =
          c.payslips.length === run.employeeCount &&
          toCents(c.totals.grossTotal) === toCents(Number(run.grossTotal)) &&
          toCents(c.totals.deductionTotal) === toCents(Number(run.deductionTotal)) &&
          toCents(c.totals.netTotal) === toCents(Number(run.netTotal)) &&
          payslipFingerprint(c.payslips.map((p) => ({ employeeId: p.employeeId, lines: p.lines, encashments: p.encashments.map((x) => x.encashmentId) }))) ===
            payslipFingerprint(stored.map((p) => ({ employeeId: p.employeeId, lines: p.lines.map((l) => ({ ...l, amount: Number(l.amount) })), encashments: p.encashmentPayments.map((x) => x.encashmentId) })));
        if (!same) throw new ConflictException('Attendance, leave, salaries, encashments or bonuses changed since this draft was calculated. Recalculate it and review the figures again.');
        const res = await tx.payrollRun.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'FINALIZED', finalizedById: user.id, finalizedAt: new Date() } });
        if (res.count === 0) throw new ConflictException('This payroll run is already finalized.');
        const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
        const net = toCents(Number(run.netTotal));
        const withheld = toCents(Number(run.deductionTotal)) - toCents(Number(run.unpaidTotal));
        const expense = net + withheld;
        const loanTotal = toCents(Number((await tx.staffLoanRepayment.aggregate({ where: { payslip: { runId: id } }, _sum: { amount: true } }))._sum.amount ?? 0));
        await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: run.campusId,
          entryDate,
          source: 'PAYROLL',
          sourceId: id,
          memo: `Payroll ${run.number} for ${periodLabel(run.period)} (${run.employeeCount} employees)`,
          userId: user.id,
          lines: [
            { accountId: acc.SALARY_EXPENSE, debit: fromCents(expense), credit: 0 },
            { accountId: acc.SALARIES_PAYABLE, debit: 0, credit: fromCents(net) },
            { accountId: acc.STAFF_LOANS, debit: 0, credit: fromCents(loanTotal) },
            { accountId: acc.PAYROLL_DEDUCTIONS, debit: 0, credit: fromCents(withheld - loanTotal) },
          ],
        });
        await this.audit.record(
          { action: 'FINALIZE', module: 'payroll', entityType: 'PayrollRun', entityId: id, campusId: run.campusId, summary: `Finalized payroll ${run.number} for ${periodLabel(run.period)}: net ${fromCents(net).toFixed(2)} for ${run.employeeCount} employees` },
          tx,
        );
        return present(await tx.payrollRun.findUniqueOrThrow({ where: { id }, select: RUN_SELECT }));
      },
      { timeout: 60_000 },
    );
    this.events.fire('Payroll', () => this.events.payrollFinalized(id));
    return done;
  }

  async pay(scope: DataScope, user: AuthenticatedUser, id: string, input: PayrollPayInput) {
    const run = await this.findRun(scope, id);
    if (run.status !== 'FINALIZED') throw new ConflictException(run.status === 'DRAFT' ? 'Finalize the payroll before paying it.' : 'This payroll run is already closed.');
    const today = await orgToday(this.prisma, scope.organizationId);
    if (input.paidOn > today) throw new BadRequestException('The payment date cannot be in the future.');
    if (input.paidOn < monthRange(run.period).startDate) throw new BadRequestException('The payment date cannot be before the payroll month.');
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.payrollRun.updateMany({
        where: { id, status: 'FINALIZED' },
        data: { status: 'PAID', paidById: user.id, paidAt: new Date(), paidOn: toDateOnly(input.paidOn), paymentMethod: input.method, paymentReference: input.reference },
      });
      if (res.count === 0) throw new ConflictException('This payroll run is already closed.');
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      const net = Number(run.netTotal);
      await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: run.campusId,
        entryDate: input.paidOn,
        source: 'PAYROLL_PAYMENT',
        sourceId: id,
        memo: `Salaries paid for payroll ${run.number}${input.reference ? ` (${input.reference})` : ''}`,
        userId: user.id,
        lines: [
          { accountId: acc.SALARIES_PAYABLE, debit: net, credit: 0 },
          { accountId: acc[accountForMethod(input.method)], debit: 0, credit: net },
        ],
      });
      await this.audit.record({ action: 'MARK_PAID', module: 'payroll', entityType: 'PayrollRun', entityId: id, campusId: run.campusId, summary: `Marked payroll ${run.number} as paid on ${input.paidOn}` }, tx);
      return present(await tx.payrollRun.findUniqueOrThrow({ where: { id }, select: RUN_SELECT }));
    });
  }

  /** A finalized but unpaid run can be reversed with a reason; its journal is reversed and the month can be run again. */
  async reverse(scope: DataScope, user: AuthenticatedUser, id: string, input: PayrollReverseInput) {
    const run = await this.findRun(scope, id);
    if (run.status === 'PAID') throw new ConflictException('Salaries for this payroll were paid, so it cannot be reversed. Correct differences in the next payroll.');
    if (run.status !== 'FINALIZED') throw new ConflictException('Only finalized payroll runs can be reversed. Delete a draft instead.');
    const entryDate = await this.postingDate(scope.organizationId, run.period);
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.payrollRun.updateMany({ where: { id, status: 'FINALIZED' }, data: { status: 'REVERSED', reversedById: user.id, reversedAt: new Date(), reverseReason: input.reason } });
      if (res.count === 0) throw new ConflictException('This payroll run was changed by someone else. Reload and try again.');
      const original = await tx.journalEntry.findFirst({ where: { organizationId: scope.organizationId, source: 'PAYROLL', sourceId: id }, include: { lines: true } });
      if (original) {
        await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: run.campusId,
          entryDate,
          source: 'PAYROLL_REVERSAL',
          sourceId: id,
          memo: `Reversal of payroll ${run.number}: ${input.reason}`,
          userId: user.id,
          reversalOfId: original.id,
          lines: original.lines.map((l) => ({ accountId: l.accountId, debit: Number(l.credit), credit: Number(l.debit) })),
        });
      }
      await this.audit.record({ action: 'REVERSE', module: 'payroll', entityType: 'PayrollRun', entityId: id, campusId: run.campusId, summary: `Reversed payroll ${run.number}: ${input.reason}` }, tx);
      return present(await tx.payrollRun.findUniqueOrThrow({ where: { id }, select: RUN_SELECT }));
    });
  }

  /**
   * CSV of a finalized payroll. BANK lists the transfers to make, with full account numbers; REGISTER lists every
   * payslip with its amounts and masked accounts. Every export is audited.
   */
  async exportRun(scope: DataScope, id: string, input: PayrollExportInput): Promise<{ filename: string; csv: string }> {
    const run = await this.findRun(scope, id);
    if (run.status !== 'FINALIZED' && run.status !== 'PAID') throw new ConflictException('Only a finalized payroll can be exported.');
    const bank = input.kind === 'BANK';
    const payslips = await this.prisma.payslip.findMany({
      where: { runId: id, ...(bank ? { paymentMethod: 'BANK_TRANSFER', netPay: { gt: 0 } } : {}) },
      select: { ...PAYSLIP_SELECT, salary: { select: { accountTitle: true } } },
      orderBy: { employeeName: 'asc' },
    });
    if (!payslips.length) throw new ConflictException('No salary in this payroll is paid by bank transfer.');
    const rows: (string | number | null)[][] = bank
      ? [
          ['Employee no.', 'Account title', 'Account number', 'Bank', 'Amount', 'Reference'],
          ...payslips.map((p) => [p.employee.employeeNumber, p.salary.accountTitle ?? p.employeeName, p.accountNumber, p.bankName, p.netPay.toFixed(2), `${run.number} ${periodLabel(run.period)}`]),
          ]
      : [
          ['Employee no.', 'Name', 'Designation', 'Working days', 'Days paid', 'Unpaid days', 'Basic', 'Gross', 'Unpaid deduction', 'Other deductions', 'Net pay', 'Payment', 'Account'],
          ...payslips.map((p) => [
            p.employee.employeeNumber,
            p.employeeName,
            p.designation,
            p.workingDays,
            p.payableDays,
            Number(p.unpaidDays),
            p.basicSalary.toFixed(2),
            p.grossPay.toFixed(2),
            p.unpaidDeduction.toFixed(2),
            p.totalDeductions.minus(p.unpaidDeduction).toFixed(2),
            p.netPay.toFixed(2),
            p.paymentMethod,
            maskAccount(p.accountNumber),
          ]),
        ];
    await this.audit.record({
      action: 'EXPORT',
      module: 'payroll',
      entityType: 'PayrollRun',
      entityId: id,
      campusId: run.campusId,
      summary: `Exported the ${bank ? 'bank transfer file' : 'payroll register'} of ${run.number} (${payslips.length} employees)`,
    });
    return { filename: `${run.number}-${bank ? 'bank' : 'register'}.csv`, csv: `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n` };
  }

  // ── Payslips ───────────────────────────────────────────────────────────────

  /**
   * A payslip for payroll staff (campus scope), or for the employee it belongs to once the payroll is finalized.
   * `scope` is null when the viewer has no payroll permission (self-service).
   */
  async payslip(scope: DataScope | null, organizationId: string, user: AuthenticatedUser, id: string) {
    const p = await this.prisma.payslip.findFirst({
      where: {
        id,
        organizationId,
        OR: [
          ...(scope ? [{ campusId: { in: hrCampuses(scope) } }] : []),
          { employee: { userId: user.id }, run: { status: { in: ['FINALIZED', 'PAID'] } } },
        ],
      },
      select: PAYSLIP_PRINT_SELECT,
    });
    if (!p) throw new NotFoundException('Payslip not found.');
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, currency: true } });
    return present({ ...p, accountNumber: maskAccount(p.accountNumber), periodLabel: periodLabel(p.run.period), organization: org });
  }

  /** Every payslip of a finalized payroll, for printing together. */
  async payslipsForPrint(scope: DataScope, runId: string) {
    const run = await this.findRun(scope, runId);
    if (run.status !== 'FINALIZED' && run.status !== 'PAID') throw new ConflictException('Payslips can be printed once the payroll is finalized.');
    const [items, organization] = await Promise.all([
      this.prisma.payslip.findMany({ where: { runId }, select: PAYSLIP_PRINT_SELECT, orderBy: [{ employeeName: 'asc' }, { id: 'asc' }] }),
      this.prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { name: true, currency: true } }),
    ]);
    return present(items.map((p) => ({ ...p, accountNumber: maskAccount(p.accountNumber), periodLabel: periodLabel(p.run.period), organization })));
  }

  /** The signed-in employee's payslips from finalized payrolls. */
  async myPayslips(organizationId: string, user: AuthenticatedUser) {
    const employee = await this.prisma.employee.findFirst({ where: { organizationId, userId: user.id }, select: EMPLOYEE_BRIEF });
    if (!employee) return { employee: null, items: [] };
    const items = await this.prisma.payslip.findMany({
      where: { employeeId: employee.id, run: { status: { in: ['FINALIZED', 'PAID'] } } },
      select: { id: true, grossPay: true, totalDeductions: true, netPay: true, run: { select: { number: true, period: true, status: true, paidOn: true } } },
      orderBy: { run: { period: 'desc' } },
      take: 36,
    });
    return present({ employee, items: items.map((i) => ({ ...i, periodLabel: periodLabel(i.run.period) })) });
  }
}
