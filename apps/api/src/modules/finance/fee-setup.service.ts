import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { FeeHeadInput, FeeStructureInput, FeeStructureListQuery, ListQuery, UpdateFeeHeadInput, UpdateFeeStructureInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { assertCampus, financeCampuses } from './finance.helpers.js';
import { LedgerService } from './ledger.service.js';

const STRUCTURE_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  classId: true,
  name: true,
  dueDay: true,
  lateFee: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  campus: { select: { id: true, name: true } },
  academicYear: { select: { id: true, name: true, isCurrent: true } },
  schoolClass: { select: { id: true, name: true } },
  items: {
    select: { id: true, feeHeadId: true, amount: true, frequency: true, feeHead: { select: { id: true, name: true, code: true, sortOrder: true } } },
    orderBy: [{ feeHead: { sortOrder: 'asc' } }, { feeHead: { name: 'asc' } }],
  },
} as const satisfies Prisma.FeeStructureSelect;

/** Accounts a fee head may credit: the fee income account or the organization's own income accounts. */
const HEAD_INCOME_ACCOUNTS = { type: 'INCOME', isActive: true, OR: [{ systemKey: null }, { systemKey: 'FEE_INCOME' }] } as const satisfies Prisma.LedgerAccountWhereInput;
const INCOME_ACCOUNT_BRIEF = { select: { id: true, code: true, name: true } } as const;

@Injectable()
export class FeeSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
  ) {}

  /** Dropdown data for fee screens (finance roles don't need `academics:view`). */
  async options(scope: DataScope) {
    const campusIds = financeCampuses(scope);
    const [campuses, years, classes, sections, heads] = await Promise.all([
      this.prisma.campus.findMany({ where: { id: { in: campusIds } }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }),
      this.prisma.academicYear.findMany({ where: { organizationId: scope.organizationId, isActive: true }, select: { id: true, name: true, startDate: true, endDate: true, isCurrent: true }, orderBy: { startDate: 'desc' } }),
      this.prisma.schoolClass.findMany({ where: { organizationId: scope.organizationId, campusId: { in: campusIds }, isActive: true }, select: { id: true, name: true, campusId: true, gradeLevel: true }, orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }] }),
      this.prisma.section.findMany({
        where: { organizationId: scope.organizationId, campusId: { in: campusIds }, isActive: true },
        select: { id: true, name: true, classId: true, campusId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.feeHead.findMany({ where: { organizationId: scope.organizationId, isActive: true }, select: { id: true, name: true, code: true, defaultFrequency: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    ]);
    return present({ campuses, academicYears: years, classes, sections, feeHeads: heads });
  }

  // ── Fee heads (organization-wide) ──────────────────────────────────────────

  async listHeads(scope: DataScope, q: ListQuery) {
    const where: Prisma.FeeHeadWhereInput = {
      organizationId: scope.organizationId,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.feeHead.findMany({
        where,
        orderBy: orderByFor(q, ['name', 'code', 'sortOrder'], [{ sortOrder: 'asc' }, { name: 'asc' }]),
        ...pageArgs(q),
        include: { incomeAccount: INCOME_ACCOUNT_BRIEF, _count: { select: { structureItems: true, voucherLines: true } } },
      }),
      this.prisma.feeHead.count({ where }),
    ]);
    return paginated(
      items.map(({ _count, ...h }) => ({ ...h, usedInStructures: _count.structureItems, billed: _count.voucherLines > 0 })),
      total,
      q,
    );
  }

  /** Income accounts a fee head can be credited to (the default fee income account is marked). */
  async incomeAccounts(scope: DataScope) {
    await this.ledger.systemAccounts(this.prisma, scope.organizationId);
    const items = await this.prisma.ledgerAccount.findMany({ where: { organizationId: scope.organizationId, ...HEAD_INCOME_ACCOUNTS }, select: { id: true, code: true, name: true, systemKey: true }, orderBy: { code: 'asc' } });
    return { items: items.map(({ systemKey, ...a }) => ({ ...a, isDefault: systemKey === 'FEE_INCOME' })) };
  }

  private async checkIncomeAccount(organizationId: string, accountId: string | null | undefined) {
    if (!accountId) return;
    const ok = await this.prisma.ledgerAccount.count({ where: { id: accountId, organizationId, ...HEAD_INCOME_ACCOUNTS } });
    if (!ok) throw new BadRequestException('Choose an active income account (not late fees or library fines).');
  }

  async createHead(scope: DataScope, input: FeeHeadInput) {
    await this.checkIncomeAccount(scope.organizationId, input.incomeAccountId);
    return this.prisma.$transaction(async (tx) => {
      const head = await tx.feeHead.create({ data: { organizationId: scope.organizationId, ...input } });
      await this.audit.record({ action: 'CREATE', module: 'fees', entityType: 'FeeHead', entityId: head.id, summary: `Created fee head ${head.name} (${head.code})`, after: head }, tx);
      return head;
    });
  }

  async updateHead(scope: DataScope, id: string, input: UpdateFeeHeadInput) {
    const before = await this.prisma.feeHead.findFirst({ where: { id, organizationId: scope.organizationId } });
    if (!before) throw new NotFoundException('Fee head not found.');
    await this.checkIncomeAccount(scope.organizationId, input.incomeAccountId);
    return this.prisma.$transaction(async (tx) => {
      // Applies to vouchers issued from now on; issued lines keep the account they were credited to.
      const head = await tx.feeHead.update({ where: { id }, data: input });
      await this.audit.record({ action: 'UPDATE', module: 'fees', entityType: 'FeeHead', entityId: id, summary: `Updated fee head ${head.name}`, before, after: head }, tx);
      return head;
    });
  }

  async removeHead(scope: DataScope, id: string) {
    const head = await this.prisma.feeHead.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: { _count: { select: { structureItems: true, voucherLines: true, concessions: true } } },
    });
    if (!head) throw new NotFoundException('Fee head not found.');
    if (head._count.structureItems || head._count.voucherLines || head._count.concessions) {
      throw new ConflictException('This fee head is in use. Deactivate it instead.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.feeHead.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'fees', entityType: 'FeeHead', entityId: id, summary: `Deleted fee head ${head.name}` }, tx);
    });
  }

  // ── Fee structures (per campus, academic year and class) ───────────────────

  async listStructures(scope: DataScope, q: FeeStructureListQuery) {
    const where: Prisma.FeeStructureWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: financeCampuses(scope, q.campusId) },
      ...(q.academicYearId ? { academicYearId: q.academicYearId } : {}),
      ...(q.classId ? { classId: q.classId } : {}),
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { schoolClass: { name: { contains: q.search, mode: 'insensitive' } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.feeStructure.findMany({
        where,
        select: { ...STRUCTURE_SELECT, _count: { select: { vouchers: true } } },
        orderBy: q.sortBy ? orderByFor(q, ['name', 'createdAt'], []) : [{ schoolClass: { gradeLevel: 'asc' } }, { schoolClass: { name: 'asc' } }],
        ...pageArgs(q),
      }),
      this.prisma.feeStructure.count({ where }),
    ]);
    return paginated(present(items.map(({ _count, ...s }) => ({ ...s, vouchers: _count.vouchers, monthlyTotal: monthlyTotal(s.items) }))), total, q);
  }

  async getStructure(scope: DataScope, id: string) {
    const s = await this.prisma.feeStructure.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } }, select: STRUCTURE_SELECT });
    if (!s) throw new NotFoundException('Fee structure not found.');
    return present({ ...s, monthlyTotal: monthlyTotal(s.items) });
  }

  private async checkRefs(organizationId: string, campusId: string, classId: string | null, academicYearId: string | null, feeHeadIds: string[]) {
    if (classId) {
      const cls = await this.prisma.schoolClass.findFirst({ where: { id: classId, organizationId, campusId }, select: { id: true } });
      if (!cls) throw new BadRequestException('The class does not belong to this campus.');
    }
    if (academicYearId) {
      const year = await this.prisma.academicYear.findFirst({ where: { id: academicYearId, organizationId }, select: { id: true } });
      if (!year) throw new BadRequestException('Academic year not found.');
    }
    if (feeHeadIds.length) {
      const heads = await this.prisma.feeHead.count({ where: { id: { in: feeHeadIds }, organizationId, isActive: true } });
      if (heads !== new Set(feeHeadIds).size) throw new BadRequestException('Every fee must use an active fee head.');
    }
  }

  async createStructure(scope: DataScope, userId: string, input: FeeStructureInput) {
    assertCampus(scope, input.campusId);
    await this.checkRefs(scope.organizationId, input.campusId, input.classId, input.academicYearId, input.items.map((i) => i.feeHeadId));
    const exists = await this.prisma.feeStructure.findUnique({ where: { academicYearId_classId: { academicYearId: input.academicYearId, classId: input.classId } }, select: { id: true } });
    if (exists) throw new ConflictException('This class already has a fee structure for that academic year. Edit it instead.');
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.feeStructure.create({
        data: {
          organizationId: scope.organizationId,
          campusId: input.campusId,
          academicYearId: input.academicYearId,
          classId: input.classId,
          name: input.name,
          dueDay: input.dueDay,
          lateFee: input.lateFee,
          createdById: userId,
          items: { create: input.items },
        },
        select: STRUCTURE_SELECT,
      });
      await this.audit.record(
        { action: 'CREATE', module: 'fees', entityType: 'FeeStructure', entityId: s.id, campusId: s.campusId, summary: `Created fee structure ${s.name} for ${s.schoolClass.name} (${s.academicYear.name})`, after: present(s) },
        tx,
      );
      return present({ ...s, monthlyTotal: monthlyTotal(s.items) });
    });
  }

  /** Changes apply to vouchers generated afterwards; issued vouchers keep their own copied lines. */
  async updateStructure(scope: DataScope, id: string, input: UpdateFeeStructureInput) {
    const before = await this.prisma.feeStructure.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } }, select: STRUCTURE_SELECT });
    if (!before) throw new NotFoundException('Fee structure not found.');
    if (input.items) await this.checkRefs(scope.organizationId, before.campusId, null, null, input.items.map((i) => i.feeHeadId));
    return this.prisma.$transaction(async (tx) => {
      if (input.items) {
        await tx.feeStructureItem.deleteMany({ where: { structureId: id } });
        await tx.feeStructureItem.createMany({ data: input.items.map((i) => ({ ...i, structureId: id })) });
      }
      const { items: _items, ...fields } = input;
      const s = await tx.feeStructure.update({ where: { id }, data: fields, select: STRUCTURE_SELECT });
      await this.audit.record(
        { action: 'UPDATE', module: 'fees', entityType: 'FeeStructure', entityId: id, campusId: s.campusId, summary: `Updated fee structure ${s.name}`, before: present(before), after: present(s) },
        tx,
      );
      return present({ ...s, monthlyTotal: monthlyTotal(s.items) });
    });
  }

  async removeStructure(scope: DataScope, id: string) {
    const s = await this.prisma.feeStructure.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: { id: true, name: true, campusId: true, _count: { select: { vouchers: true } } },
    });
    if (!s) throw new NotFoundException('Fee structure not found.');
    if (s._count.vouchers) throw new ConflictException('Vouchers were issued from this structure. Deactivate it instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.feeStructure.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'fees', entityType: 'FeeStructure', entityId: id, campusId: s.campusId, summary: `Deleted fee structure ${s.name}` }, tx);
    });
  }
}

function monthlyTotal(items: readonly { amount: { toNumber(): number } | number; frequency: string }[]): number {
  return items.filter((i) => i.frequency === 'MONTHLY').reduce((t, i) => t + Math.round((typeof i.amount === 'number' ? i.amount : i.amount.toNumber()) * 100), 0) / 100;
}
