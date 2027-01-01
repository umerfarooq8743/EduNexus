import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { employeeName, monthRange, periodLabel } from '@school/shared';
import type { PayrollBonusInput, PayrollBonusListQuery } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from '../finance/finance.helpers.js';
import { EMPLOYEE_BRIEF, employedRange, hrCampuses } from './hr.helpers.js';
import { payrollLocked } from './staff-attendance.service.js';

type Db = Prisma.TransactionClient;

const SELECT = {
  id: true,
  campusId: true,
  period: true,
  amount: true,
  reason: true,
  isTaxable: true,
  createdAt: true,
  employee: { select: EMPLOYEE_BRIEF },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.PayrollBonusSelect;

/** One-off bonuses of these employees for a payroll month. */
export async function bonusesFor(db: Db, employeeIds: string[], period: string): Promise<Map<string, { reason: string; amount: number; isTaxable: boolean }[]>> {
  const rows = await db.payrollBonus.findMany({ where: { employeeId: { in: employeeIds }, period }, select: { employeeId: true, reason: true, amount: true, isTaxable: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const out = new Map<string, { reason: string; amount: number; isTaxable: boolean }[]>();
  for (const r of rows) out.set(r.employeeId, [...(out.get(r.employeeId) ?? []), { reason: r.reason, amount: Number(r.amount), isTaxable: r.isTaxable }]);
  return out;
}

/** The month a year ahead of `today` (YYYY-MM): bonuses can be planned up to then. */
const lastPlannablePeriod = (today: string) => `${Number(today.slice(0, 4)) + 1}-${today.slice(5, 7)}`;

/**
 * One-off bonuses: HR adds an amount to an employee's pay for a payroll month, with a reason. Draft payrolls pick
 * them up when calculated; once that month's payroll is finalized they can't be added or removed (also enforced
 * by a database trigger). Amounts are not written to the audit log, like salaries.
 */
@Injectable()
export class PayrollBonusesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(scope: DataScope, access: AccessContext, q: PayrollBonusListQuery) {
    const where: Prisma.PayrollBonusWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: hrCampuses(scope, q.campusId) },
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.period ? { period: q.period } : {}),
      ...(q.search
        ? { OR: [{ reason: { contains: q.search, mode: 'insensitive' } }, { employee: { OR: [{ firstName: { contains: q.search, mode: 'insensitive' } }, { lastName: { contains: q.search, mode: 'insensitive' } }, { employeeNumber: { contains: q.search, mode: 'insensitive' } }] } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.payrollBonus.findMany({ where, select: SELECT, orderBy: orderByFor(q, ['period', 'amount', 'createdAt'], [{ period: 'desc' }, { createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.payrollBonus.count({ where }),
    ]);
    // Which campus months are closed by a finalized payroll.
    const keys = [...new Set(items.map((b) => `${b.campusId}|${b.period}`))];
    const closed = new Set(
      keys.length
        ? (
            await this.prisma.payrollRun.findMany({
              where: { status: { in: ['FINALIZED', 'PAID'] }, OR: keys.map((k) => ({ campusId: k.split('|')[0]!, period: k.split('|')[1]! })) },
              select: { campusId: true, period: true },
            })
          ).map((r) => `${r.campusId}|${r.period}`)
        : [],
    );
    return paginated(
      present(
        items.map((b) => {
          const locked = closed.has(`${b.campusId}|${b.period}`);
          return { ...b, periodLabel: periodLabel(b.period), locked, canRemove: !locked && access.hasAtCampus('payroll:create', b.campusId) };
        }),
      ),
      total,
      q,
    );
  }

  async create(scope: DataScope, user: { id: string }, input: PayrollBonusInput) {
    const e = await this.prisma.employee.findFirst({ where: { id: input.employeeId, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } } });
    if (!e) throw new NotFoundException('Employee not found.');
    if (e.status === 'SUSPENDED') throw new BadRequestException('Suspended employees are left out of payroll, so a bonus would not be paid.');
    if (!employedRange(e, monthRange(input.period))) throw new BadRequestException(`${employeeName(e)} is not employed in ${periodLabel(input.period)}.`);
    const today = await orgToday(this.prisma, scope.organizationId);
    if (input.period > lastPlannablePeriod(today)) throw new BadRequestException('Bonuses can be planned at most a year ahead.');
    return this.prisma.$transaction(async (tx) => {
      if (await payrollLocked(tx, e.campusId, input.period)) throw new ConflictException(`Payroll for ${periodLabel(input.period)} is finalized, so bonuses for that month can't change.`);
      const b = await tx.payrollBonus.create({
        data: { organizationId: scope.organizationId, campusId: e.campusId, employeeId: e.id, period: input.period, amount: input.amount, reason: input.reason, isTaxable: input.isTaxable, createdById: user.id },
        select: SELECT,
      });
      // The amount stays out of the audit log, like salaries.
      await this.audit.record(
        { action: 'CREATE', module: 'payroll', entityType: 'PayrollBonus', entityId: b.id, campusId: e.campusId, summary: `Added a ${input.isTaxable ? 'taxable' : 'tax-free'} bonus for ${employeeName(e)} in ${periodLabel(input.period)}: ${input.reason}` },
        tx,
      );
      return present({ ...b, periodLabel: periodLabel(b.period), locked: false, canRemove: true });
    });
  }

  async remove(scope: DataScope, id: string) {
    const b = await this.prisma.payrollBonus.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } }, select: SELECT });
    if (!b) throw new NotFoundException('Bonus not found.');
    try {
      await this.prisma.$transaction(async (tx) => {
        if (await payrollLocked(tx, b.campusId, b.period)) throw new ConflictException(`Payroll for ${periodLabel(b.period)} is finalized, so this bonus was paid and can't be removed.`);
        await tx.payrollBonus.delete({ where: { id } });
        await this.audit.record(
          { action: 'DELETE', module: 'payroll', entityType: 'PayrollBonus', entityId: id, campusId: b.campusId, summary: `Removed the bonus for ${employeeName(b.employee)} in ${periodLabel(b.period)}: ${b.reason}` },
          tx,
        );
      });
    } catch (e) {
      if (e instanceof Error && e.message.includes('so its bonuses cannot change')) throw new ConflictException(`Payroll for ${periodLabel(b.period)} is finalized, so this bonus can't be removed.`);
      throw e;
    }
  }
}
