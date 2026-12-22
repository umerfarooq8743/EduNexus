import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { TaxSlab } from '@school/shared';
import type { PayrollSettingsInput, TaxTableInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { present, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';

type Db = Prisma.TransactionClient;

/** How overtime is paid; defaults apply until an organization sets its own. */
export async function payrollSettings(db: Db, organizationId: string): Promise<{ hoursPerDay: number; multiplier: number }> {
  const s = await db.payrollSettings.findUnique({ where: { organizationId } });
  return { hoursPerDay: Number(s?.hoursPerDay ?? 8), multiplier: Number(s?.overtimeMultiplier ?? 1.5) };
}

/** The tax slabs in force on a date, or null when the organization has no table for it. */
export async function taxSlabsFor(db: Db, organizationId: string, date: string): Promise<TaxSlab[] | null> {
  const t = await db.incomeTaxTable.findFirst({ where: { organizationId, startDate: { lte: toDateOnly(date) }, endDate: { gte: toDateOnly(date) } }, select: { slabs: true } });
  return t ? (t.slabs as unknown as TaxSlab[]) : null;
}

const isOverlap = (e: unknown) => e instanceof Error && e.message.includes('income_tax_tables_no_overlap');

/** Organization-wide payroll setup: overtime rate and income-tax tables. Rates are always entered by the school. */
@Injectable()
export class PayrollSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async settings(scope: DataScope) {
    const s = await payrollSettings(this.prisma, scope.organizationId);
    return { hoursPerDay: s.hoursPerDay, overtimeMultiplier: s.multiplier };
  }

  async saveSettings(scope: DataScope, input: PayrollSettingsInput) {
    const before = await this.settings(scope);
    await this.prisma.$transaction(async (tx) => {
      await tx.payrollSettings.upsert({ where: { organizationId: scope.organizationId }, create: { organizationId: scope.organizationId, ...input }, update: input });
      await this.audit.record({ action: 'UPDATE', module: 'payroll', entityType: 'PayrollSettings', entityId: scope.organizationId, summary: 'Updated the overtime rate', before, after: input }, tx);
    });
    return input;
  }

  async taxTables(scope: DataScope) {
    return { items: present(await this.prisma.incomeTaxTable.findMany({ where: { organizationId: scope.organizationId }, orderBy: { startDate: 'desc' } })) };
  }

  async saveTaxTable(scope: DataScope, id: string | null, input: TaxTableInput) {
    const before = id ? await this.find(scope, id) : null;
    const data = { name: input.name, startDate: toDateOnly(input.startDate), endDate: toDateOnly(input.endDate), slabs: input.slabs as unknown as Prisma.InputJsonValue };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const t = id ? await tx.incomeTaxTable.update({ where: { id }, data }) : await tx.incomeTaxTable.create({ data: { organizationId: scope.organizationId, ...data } });
        await this.audit.record({ action: id ? 'UPDATE' : 'CREATE', module: 'payroll', entityType: 'IncomeTaxTable', entityId: t.id, summary: `${id ? 'Updated' : 'Added'} income tax table ${t.name}`, before, after: t }, tx);
        return present(t);
      });
    } catch (e) {
      if (isOverlap(e)) throw new ConflictException('Another tax table already covers some of these dates.');
      throw e;
    }
  }

  async removeTaxTable(scope: DataScope, id: string) {
    const before = await this.find(scope, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.incomeTaxTable.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'payroll', entityType: 'IncomeTaxTable', entityId: id, summary: `Deleted income tax table ${before.name}`, before }, tx);
    });
  }

  private async find(scope: DataScope, id: string) {
    const t = await this.prisma.incomeTaxTable.findFirst({ where: { id, organizationId: scope.organizationId } });
    if (!t) throw new NotFoundException('Tax table not found.');
    return t;
  }
}
