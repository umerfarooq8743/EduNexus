import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  EMPLOYEE_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  FEE_VOUCHER_STATUS_LABELS,
  GENDER_LABELS,
  REPORT_DATASETS,
  REPORT_FORMAT_LABELS,
  REPORT_ROW_LIMIT,
  STUDENT_STATUS_LABELS,
  csvCell,
  periodLabel,
  reportDataset,
  summarizeAttendance,
  voucherBalance,
  type AttendanceCounts,
  type ReportDataset,
  type ReportDatasetKey,
} from '@school/shared';
import { dateSchema, idSchema, periodSchema, type ExportReportInput, type ReportListQuery, type RunReportInput, type SaveReportInput, type UpdateReportInput } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { XLSX_TYPE, xlsx } from '../../common/xlsx.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from '../finance/finance.helpers.js';

type Cell = string | number | null;
type Row = Record<string, Cell>;
type Filters = Record<string, string | undefined>;

const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;
const sectionLabel = (s: { name: string; schoolClass: { name: string } } | null | undefined) => (s ? `${s.schoolClass.name} – ${s.name}` : null);

const REPORT_SELECT = {
  id: true,
  name: true,
  description: true,
  dataset: true,
  columns: true,
  filters: true,
  sortBy: true,
  sortOrder: true,
  isShared: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.ReportDefinitionSelect;
type SavedReport = Prisma.ReportDefinitionGetPayload<{ select: typeof REPORT_SELECT }>;

/** One row more than the limit, to know whether the report was cut short. */
const TAKE = REPORT_ROW_LIMIT + 1;

/**
 * The report designer: fixed datasets with whitelisted columns and filters, never user SQL. The dataset's own
 * permission and the viewer's record scope are applied on every run, so a shared report shows each colleague
 * only what they may see anyway.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: RecordScopeService,
    private readonly audit: AuditService,
  ) {}

  datasets(viewer: Viewer, access: AccessContext): ReportDataset[] {
    return REPORT_DATASETS.filter((d) => this.campusesFor(viewer, access, d).length > 0);
  }

  async run(viewer: Viewer, access: AccessContext, input: RunReportInput) {
    const { dataset, rows, truncated } = await this.build(viewer, access, input);
    const columns = input.columns.map((key) => dataset.columns.find((c) => c.key === key)!);
    return { dataset: dataset.key, columns, rows: rows.map((r) => pick(r, input.columns)), total: rows.length, truncated };
  }

  /** The report as a file. CSV is UTF-8 with a BOM (so Excel reads it correctly) and CRLF line ends. */
  async file(viewer: Viewer, access: AccessContext, input: ExportReportInput, name?: string): Promise<{ filename: string; type: string; data: Buffer; rows: number }> {
    const { dataset: key, columns, rows, total } = await this.run(viewer, access, input);
    const today = await orgToday(this.prisma, viewer.scope.organizationId);
    const filename = `${key}-${today}.${input.format.toLowerCase()}`;
    const cells = rows.map((r) => columns.map((c) => r[c.key] ?? null));
    if (input.format === 'XLSX') return { filename, type: XLSX_TYPE, data: xlsx(name ?? reportDataset(key)!.label, columns, cells), rows: total };
    const lines = [columns.map((c) => csvCell(c.label)), ...cells.map((r) => r.map(csvCell))].map((l) => l.join(','));
    return { filename, type: 'text/csv; charset=utf-8', data: Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`), rows: total };
  }

  async export(viewer: Viewer, access: AccessContext, input: ExportReportInput) {
    const file = await this.file(viewer, access, input);
    const label = reportDataset(input.dataset)!.label;
    await this.audit.record({
      action: 'EXPORT',
      module: 'reports',
      entityType: 'Report',
      entityId: input.dataset,
      campusId: viewer.scope.campusIds.length === 1 ? viewer.scope.campusIds[0]! : null,
      summary: `Exported the ${label} report as ${REPORT_FORMAT_LABELS[input.format]} (${file.rows} rows${file.rows === REPORT_ROW_LIMIT ? ', the most allowed' : ''})`,
      after: { columns: input.columns, filters: input.filters },
    });
    return file;
  }

  // ── Building rows ──────────────────────────────────────────────────────────

  /** Campuses in the current view where the viewer also holds the dataset's own permission. */
  private campusesFor(viewer: Viewer, access: AccessContext, dataset: ReportDataset): string[] {
    const allowed = new Set(access.campusesWith(dataset.permission));
    return viewer.scope.campusIds.filter((c) => allowed.has(c));
  }

  private async build(viewer: Viewer, access: AccessContext, input: RunReportInput) {
    const dataset = reportDataset(input.dataset)!;
    const campusIds = this.campusesFor(viewer, access, dataset);
    if (!campusIds.length) throw new ForbiddenException('You do not have permission to report on this data.');
    const filters = checkDefinition(dataset, input);
    // Record limits (assigned sections, own records) come from the dataset's permission, not from `reports:view`.
    const rs = await this.records.resolve({ userId: viewer.userId, scope: { ...viewer.scope, campusIds, limits: access.recordLimits(dataset.permission, campusIds) } });
    const all = await this.rowsFor(input.dataset, rs, filters);
    const truncated = all.length > REPORT_ROW_LIMIT;
    const rows = truncated ? all.slice(0, REPORT_ROW_LIMIT) : all;
    if (input.sortBy) {
      const key = input.sortBy;
      const direction = input.sortOrder === 'desc' ? -1 : 1;
      rows.sort((a, b) => compareCells(a[key] ?? null, b[key] ?? null, direction));
    }
    return { dataset, rows, truncated };
  }

  private rowsFor(dataset: ReportDatasetKey, rs: RecordScope, f: Filters): Promise<Row[]> {
    switch (dataset) {
      case 'students':
        return this.students(rs, f);
      case 'attendance':
        return this.attendance(rs, f);
      case 'fee_vouchers':
        return this.feeVouchers(rs, f);
      case 'employees':
        return this.employees(rs, f);
      case 'exam_results':
        return this.examResults(rs, f);
    }
  }

  private async students(rs: RecordScope, f: Filters): Promise<Row[]> {
    const rows = await this.prisma.student.findMany({
      where: {
        AND: [
          RecordScopeService.studentWhere(rs),
          f['status'] ? { status: f['status'] as Prisma.StudentWhereInput['status'] } : {},
          f['gender'] ? { gender: f['gender'] as Prisma.StudentWhereInput['gender'] } : {},
          f['sectionId'] ? { enrollments: { some: { sectionId: f['sectionId'], status: 'ACTIVE', academicYear: { isCurrent: true } } } } : {},
        ],
      },
      select: {
        admissionNumber: true,
        firstName: true,
        lastName: true,
        gender: true,
        dateOfBirth: true,
        status: true,
        admissionDate: true,
        phone: true,
        email: true,
        campus: { select: { name: true } },
        enrollments: {
          where: { academicYear: { isCurrent: true } },
          select: { rollNumber: true, section: { select: { name: true, schoolClass: { select: { name: true } } } } },
          orderBy: { startDate: 'desc' },
          take: 1,
        },
      },
      orderBy: { admissionNumber: 'asc' },
      take: TAKE,
    });
    return rows.map((s) => {
      const current = s.enrollments[0];
      return {
        admissionNumber: s.admissionNumber,
        name: fullName(s),
        gender: GENDER_LABELS[s.gender],
        dateOfBirth: fromDateOnly(s.dateOfBirth),
        status: STUDENT_STATUS_LABELS[s.status],
        campus: s.campus.name,
        className: current?.section.schoolClass.name ?? null,
        section: sectionLabel(current?.section),
        rollNumber: current?.rollNumber ?? null,
        admissionDate: fromDateOnly(s.admissionDate),
        phone: s.phone,
        email: s.email,
      };
    });
  }

  private async attendance(rs: RecordScope, f: Filters): Promise<Row[]> {
    const groups = await this.prisma.studentAttendance.groupBy({
      by: ['studentId', 'status'],
      where: {
        AND: [
          { organizationId: rs.organizationId, periodId: null, date: { gte: toDateOnly(f['from']!), lte: toDateOnly(f['to']!) } },
          RecordScopeService.attendanceWhere(rs),
          f['sectionId'] ? { sectionId: f['sectionId'] } : {},
        ],
      },
      _count: { _all: true },
    });
    const byStudent = new Map<string, AttendanceCounts>();
    for (const g of groups) byStudent.set(g.studentId, { ...byStudent.get(g.studentId), [g.status]: g._count._all });
    const students = await this.prisma.student.findMany({
      where: { id: { in: [...byStudent.keys()] } },
      select: {
        id: true,
        admissionNumber: true,
        firstName: true,
        lastName: true,
        enrollments: { select: { section: { select: { name: true, schoolClass: { select: { name: true } } } } }, orderBy: { startDate: 'desc' }, take: 1 },
      },
      orderBy: { admissionNumber: 'asc' },
      take: TAKE,
    });
    return students.map((s) => {
      const c = byStudent.get(s.id)!;
      const summary = summarizeAttendance(c);
      return {
        admissionNumber: s.admissionNumber,
        name: fullName(s),
        section: sectionLabel(s.enrollments[0]?.section),
        present: c.PRESENT ?? 0,
        absent: c.ABSENT ?? 0,
        late: c.LATE ?? 0,
        halfDay: c.HALF_DAY ?? 0,
        leave: (c.LEAVE ?? 0) + (c.EXCUSED ?? 0),
        marked: summary.total,
        rate: summary.percentage,
      };
    });
  }

  private async feeVouchers(rs: RecordScope, f: Filters): Promise<Row[]> {
    const rows = await this.prisma.feeVoucher.findMany({
      where: {
        organizationId: rs.organizationId,
        campusId: { in: [...rs.fullCampusIds] },
        ...(f['period'] ? { period: f['period'] } : {}),
        ...(f['status'] ? { status: f['status'] as Prisma.FeeVoucherWhereInput['status'] } : {}),
        ...(f['sectionId'] ? { sectionId: f['sectionId'] } : {}),
      },
      select: {
        number: true,
        period: true,
        dueDate: true,
        netAmount: true,
        fineAmount: true,
        paidAmount: true,
        status: true,
        student: { select: { admissionNumber: true, firstName: true, lastName: true } },
        section: { select: { name: true, schoolClass: { select: { name: true } } } },
      },
      orderBy: [{ period: 'desc' }, { number: 'asc' }],
      take: TAKE,
    });
    return rows.map((v) => {
      const amounts = { netAmount: v.netAmount.toNumber(), fineAmount: v.fineAmount.toNumber(), paidAmount: v.paidAmount.toNumber() };
      return {
        number: v.number,
        admissionNumber: v.student.admissionNumber,
        student: fullName(v.student),
        section: sectionLabel(v.section),
        period: periodLabel(v.period),
        dueDate: fromDateOnly(v.dueDate),
        netAmount: amounts.netAmount,
        fines: amounts.fineAmount,
        paid: amounts.paidAmount,
        // A cancelled voucher is no longer owed.
        balance: v.status === 'CANCELLED' ? 0 : voucherBalance(amounts),
        status: FEE_VOUCHER_STATUS_LABELS[v.status],
      };
    });
  }

  private async employees(rs: RecordScope, f: Filters): Promise<Row[]> {
    const rows = await this.prisma.employee.findMany({
      where: {
        organizationId: rs.organizationId,
        campusId: { in: [...rs.fullCampusIds] },
        ...(f['status'] ? { status: f['status'] as Prisma.EmployeeWhereInput['status'] } : {}),
        ...(f['employmentType'] ? { employmentType: f['employmentType'] as Prisma.EmployeeWhereInput['employmentType'] } : {}),
      },
      select: {
        employeeNumber: true,
        firstName: true,
        lastName: true,
        employmentType: true,
        status: true,
        joinDate: true,
        phone: true,
        email: true,
        campus: { select: { name: true } },
        designation: { select: { name: true } },
        department: { select: { name: true } },
      },
      orderBy: { employeeNumber: 'asc' },
      take: TAKE,
    });
    return rows.map((e) => ({
      employeeNumber: e.employeeNumber,
      name: fullName(e),
      designation: e.designation?.name ?? null,
      department: e.department?.name ?? null,
      campus: e.campus.name,
      employmentType: EMPLOYMENT_TYPE_LABELS[e.employmentType],
      status: EMPLOYEE_STATUS_LABELS[e.status],
      joinDate: fromDateOnly(e.joinDate),
      phone: e.phone,
      email: e.email,
    }));
  }

  private async examResults(rs: RecordScope, f: Filters): Promise<Row[]> {
    const rows = await this.prisma.examResult.findMany({
      where: {
        organizationId: rs.organizationId,
        publication: { withdrawnAt: null },
        exam: { academicYear: { isCurrent: true } },
        ...(f['sectionId'] ? { sectionId: f['sectionId'] } : {}),
        OR: [
          { campusId: { in: [...rs.fullCampusIds] } },
          { sectionId: { in: [...rs.sectionIds] } },
          { campusId: { in: [...rs.ownCampusIds] }, student: { userId: rs.ownUserId } },
        ],
      },
      select: {
        percentage: true,
        grade: true,
        isPass: true,
        sectionRank: true,
        exam: { select: { name: true } },
        student: { select: { admissionNumber: true, firstName: true, lastName: true } },
        section: { select: { name: true, schoolClass: { select: { name: true } } } },
      },
      orderBy: [{ exam: { startDate: 'asc' } }, { student: { admissionNumber: 'asc' } }],
      take: TAKE,
    });
    return rows.map((r) => ({
      exam: r.exam.name,
      admissionNumber: r.student.admissionNumber,
      name: fullName(r.student),
      section: sectionLabel(r.section),
      percentage: Number(r.percentage),
      grade: r.grade,
      result: r.isPass ? 'Pass' : 'Fail',
      sectionRank: r.sectionRank,
    }));
  }

  // ── Saved reports ──────────────────────────────────────────────────────────

  private present(r: SavedReport, viewer: Viewer, access: AccessContext) {
    const isMine = r.createdById === viewer.userId;
    return {
      ...r,
      datasetLabel: reportDataset(r.dataset)?.label ?? r.dataset,
      isMine,
      canEdit: isMine && access.hasAny('reports:edit'),
      canDelete: access.hasAny('reports:delete') && (isMine || access.hasOrganizationWide('reports:delete')),
    };
  }

  /** Own reports and shared ones, but only for datasets the viewer can run. */
  private visible(viewer: Viewer, access: AccessContext): Prisma.ReportDefinitionWhereInput {
    return {
      organizationId: viewer.scope.organizationId,
      dataset: { in: REPORT_DATASETS.filter((d) => access.hasAny(d.permission)).map((d) => d.key) },
      OR: [{ createdById: viewer.userId }, { isShared: true }],
    };
  }

  async list(viewer: Viewer, access: AccessContext, q: ReportListQuery) {
    const where: Prisma.ReportDefinitionWhereInput = {
      AND: [this.visible(viewer, access), q.dataset ? { dataset: q.dataset } : {}, q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}],
    };
    const [items, total] = await Promise.all([
      this.prisma.reportDefinition.findMany({ where, select: REPORT_SELECT, orderBy: orderByFor(q, ['name', 'createdAt', 'updatedAt'], [{ name: 'asc' }]), ...pageArgs(q) }),
      this.prisma.reportDefinition.count({ where }),
    ]);
    return paginated(items.map((r) => this.present(r, viewer, access)), total, q);
  }

  private async find(viewer: Viewer, access: AccessContext, id: string): Promise<SavedReport> {
    const r = await this.prisma.reportDefinition.findFirst({ where: { AND: [{ id }, this.visible(viewer, access)] }, select: REPORT_SELECT });
    if (!r) throw new NotFoundException('Report not found.');
    return r;
  }

  async get(viewer: Viewer, access: AccessContext, id: string) {
    return this.present(await this.find(viewer, access, id), viewer, access);
  }

  async create(viewer: Viewer, access: AccessContext, input: SaveReportInput) {
    const dataset = reportDataset(input.dataset)!;
    if (!access.hasAny(dataset.permission)) throw new ForbiddenException('You do not have permission to report on this data.');
    const filters = checkDefinition(dataset, input);
    await this.assertNameFree(viewer, input.name);
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.reportDefinition.create({
        data: { organizationId: viewer.scope.organizationId, createdById: viewer.userId, ...input, filters, sortBy: input.sortBy ?? null },
        select: REPORT_SELECT,
      });
      await this.audit.record({ action: 'CREATE', module: 'reports', entityType: 'ReportDefinition', entityId: r.id, summary: `Saved report ${r.name}${r.isShared ? ' (shared)' : ''}`, after: r }, tx);
      return this.present(r, viewer, access);
    });
  }

  async update(viewer: Viewer, access: AccessContext, id: string, input: UpdateReportInput) {
    const before = await this.find(viewer, access, id);
    if (before.createdById !== viewer.userId) throw new ForbiddenException('Only the owner can change this report. Save your own copy instead.');
    const next = {
      columns: input.columns ?? before.columns,
      filters: input.filters ?? (before.filters as Record<string, string>),
      sortBy: input.sortBy === undefined ? before.sortBy : input.sortBy,
    };
    const filters = checkDefinition(reportDataset(before.dataset)!, next);
    if (input.name !== undefined && input.name !== before.name) await this.assertNameFree(viewer, input.name);
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.reportDefinition.update({ where: { id }, data: { ...input, ...next, filters }, select: REPORT_SELECT });
      await this.audit.record({ action: 'UPDATE', module: 'reports', entityType: 'ReportDefinition', entityId: id, summary: `Updated report ${r.name}`, before, after: r }, tx);
      return this.present(r, viewer, access);
    });
  }

  async remove(viewer: Viewer, access: AccessContext, id: string) {
    const r = await this.find(viewer, access, id);
    if (r.createdById !== viewer.userId && !access.hasOrganizationWide('reports:delete')) throw new ForbiddenException('Only the owner can delete this report.');
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.reportDefinition.deleteMany({ where: { id } });
      if (!count) throw new ConflictException('This report was already deleted.');
      await this.audit.record({ action: 'DELETE', module: 'reports', entityType: 'ReportDefinition', entityId: id, summary: `Deleted report ${r.name}`, before: r }, tx);
    });
  }

  private async assertNameFree(viewer: Viewer, name: string) {
    const taken = await this.prisma.reportDefinition.count({ where: { organizationId: viewer.scope.organizationId, createdById: viewer.userId, name } });
    if (taken) throw new BadRequestException('You already have a report with this name.');
  }
}

/** Check columns, sort and filter values against the dataset; returns the filters that are actually set. */
function checkDefinition(dataset: ReportDataset, input: { columns: readonly string[]; filters: Record<string, string>; sortBy?: string | null }): Record<string, string> {
  const known = new Set(dataset.columns.map((c) => c.key));
  const unknown = input.columns.find((c) => !known.has(c));
  if (unknown) throw new BadRequestException(`Unknown column “${unknown}”.`);
  if (new Set(input.columns).size !== input.columns.length) throw new BadRequestException('Each column can be used only once.');
  if (input.sortBy && !known.has(input.sortBy)) throw new BadRequestException(`Unknown sort column “${input.sortBy}”.`);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.filters)) {
    const filter = dataset.filters.find((f) => f.key === key);
    if (!filter) throw new BadRequestException(`Unknown filter “${key}”.`);
    if (value === '') continue;
    const valid =
      filter.type === 'select'
        ? !!filter.options?.some((o) => o.value === value)
        : { section: idSchema, month: periodSchema, date: dateSchema }[filter.type].safeParse(value).success;
    if (!valid) throw new BadRequestException(`Choose a valid value for “${filter.label}”.`);
    out[key] = value;
  }
  const missing = dataset.filters.find((f) => f.required && !out[f.key]);
  if (missing) throw new BadRequestException(`“${missing.label}” is required.`);
  if (out['from'] && out['to'] && out['from'] > out['to']) throw new BadRequestException('The start date must be on or before the end date.');
  return out;
}

const pick = (row: Row, keys: readonly string[]): Row => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));

/** Numbers by value, text by language order; empty cells always come last. */
function compareCells(a: Cell, b: Cell, direction: 1 | -1): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return direction * (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true }));
}
