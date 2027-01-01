import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  ANALYTICS_EXPORT_VIEW_LABELS,
  ANALYTICS_SNAPSHOT_SOURCE_LABELS,
  REPORT_FORMAT_LABELS,
  RISK_LEVEL_LABELS,
  csvCell,
  type ReportFormat,
} from '@school/shared';
import type { AnalyticsExportInput } from '@school/validation';
import { XLSX_TYPE, xlsx, type SheetColumn } from '../../common/xlsx.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope, RecordLimit } from '../access/access-context.js';
import type { Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from '../finance/finance.helpers.js';
import { AnalyticsHistoryService } from './analytics-history.service.js';
import { AnalyticsService } from './analytics.service.js';
import { CampusComparisonService, type CampusMetrics } from './campus-comparison.service.js';

type Cell = string | number | null;
interface Table {
  columns: SheetColumn[];
  rows: Cell[][];
}

const NO_ACCESS = 'No access';

/** Campus comparison columns, in the order shown on screen; each belongs to one permission-checked group. */
const CAMPUS_COLUMNS: { label: string; group: keyof CampusMetrics; type: SheetColumn['type']; value: (m: CampusMetrics) => number | null | undefined }[] = [
  { label: 'Active students', group: 'enrollment', type: 'number', value: (m) => m.enrollment?.activeStudents },
  { label: 'Retention (%)', group: 'enrollment', type: 'percent', value: (m) => m.enrollment?.retention },
  { label: 'Applications', group: 'admissions', type: 'number', value: (m) => m.admissions?.applications },
  { label: 'Admitted (%)', group: 'admissions', type: 'percent', value: (m) => m.admissions?.conversion },
  { label: 'Student attendance (%)', group: 'attendance', type: 'percent', value: (m) => m.attendance?.rate },
  { label: 'Average result (%)', group: 'academics', type: 'percent', value: (m) => m.academics?.average },
  { label: 'Pass rate (%)', group: 'academics', type: 'percent', value: (m) => m.academics?.passRate },
  { label: 'Fees collected (%)', group: 'fees', type: 'percent', value: (m) => m.fees?.collectionRate },
  { label: 'Collections', group: 'fees', type: 'money', value: (m) => m.fees?.collectedInRange },
  { label: 'Outstanding', group: 'fees', type: 'money', value: (m) => m.fees?.outstanding },
  { label: 'Overdue', group: 'fees', type: 'money', value: (m) => m.fees?.overdue },
  { label: 'Employees', group: 'staff', type: 'number', value: (m) => m.staff?.activeEmployees },
  { label: 'Staff attendance (%)', group: 'staffAttendance', type: 'percent', value: (m) => m.staffAttendance?.rate },
  { label: 'Payroll (net)', group: 'payroll', type: 'money', value: (m) => m.payroll?.net },
];

/** The narrower of two record limits (own records < assigned sections < whole campus). */
function narrower(a: RecordLimit | undefined, b: RecordLimit | undefined): RecordLimit | undefined {
  if (a === 'OWN_RECORDS' || b === 'OWN_RECORDS') return 'OWN_RECORDS';
  return a ?? b;
}

/**
 * Analytics as CSV or Excel. Needs `analytics:export` and, at the same campuses, `analytics:view`; the narrower record
 * scope of the two applies, so teachers get only their sections. Fee figures and the fee reason appear only where the
 * viewer may see fees, exactly as on screen. CSV cells that look like formulas are prefixed with an apostrophe, and
 * Excel cells are written as text or numbers, never formulas. Every export is audited.
 */
@Injectable()
export class AnalyticsExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
    private readonly history: AnalyticsHistoryService,
    private readonly campuses: CampusComparisonService,
    private readonly audit: AuditService,
  ) {}

  /** The export scope narrowed to campuses where analytics may also be viewed, with the stricter record limits. */
  private viewerFor(viewer: Viewer, access: AccessContext): Viewer {
    const viewable = new Set(access.campusesWith('analytics:view'));
    const campusIds = viewer.scope.campusIds.filter((c) => viewable.has(c));
    if (!campusIds.length) throw new ForbiddenException('Exporting analytics also needs permission to view them.');
    const viewLimits = access.recordLimits('analytics:view', campusIds);
    const limits: Record<string, RecordLimit> = {};
    for (const c of campusIds) {
      const l = narrower(viewLimits[c], viewer.scope.limits?.[c]);
      if (l) limits[c] = l;
    }
    const scope: DataScope = { organizationId: viewer.scope.organizationId, campusIds, organizationWide: viewer.scope.organizationWide };
    if (Object.keys(limits).length) scope.limits = limits;
    return { userId: viewer.userId, scope };
  }

  private async table(viewer: Viewer, access: AccessContext, q: AnalyticsExportInput): Promise<Table> {
    const f = { campusId: q.campusId, sectionId: q.sectionId };
    switch (q.view) {
      case 'STUDENTS': {
        const { students } = await this.analytics.assess(viewer, access, f);
        return {
          columns: [
            { label: 'Student', type: 'text' },
            { label: 'Admission number', type: 'text' },
            { label: 'Section', type: 'text' },
            { label: 'Risk level', type: 'text' },
            { label: 'Risk score', type: 'number' },
            { label: 'Attendance (%)', type: 'percent' },
            { label: 'Latest result (%)', type: 'percent' },
            { label: 'Latest exam', type: 'text' },
            { label: 'Reasons', type: 'text' },
          ],
          rows: AnalyticsService.rank(students, q).map((s) => [
            s.student.name,
            s.student.admissionNumber,
            s.section.name,
            RISK_LEVEL_LABELS[s.level],
            s.score,
            s.attendance,
            s.latest?.percentage ?? null,
            s.latest?.exam ?? null,
            s.factors.length ? s.factors.map((x) => `${x.label}: ${x.detail}`).join('; ') : s.insufficientData ? 'Not enough data yet' : 'No warning signs',
          ]),
        };
      }
      case 'SECTIONS': {
        const o = await this.analytics.overview(viewer, access, f);
        return {
          columns: [
            { label: 'Section', type: 'text' },
            { label: 'Students', type: 'number' },
            { label: 'Average score (%)', type: 'percent' },
            { label: 'Pass rate (%)', type: 'percent' },
            { label: 'Attendance (%)', type: 'percent' },
            { label: RISK_LEVEL_LABELS.HIGH, type: 'number' },
            { label: RISK_LEVEL_LABELS.MEDIUM, type: 'number' },
          ],
          rows: o.sections.map((s) => [s.section.name, s.students, s.averageScore, s.passRate, s.attendance, s.highRisk, s.needsAttention]),
        };
      }
      case 'SUBJECTS': {
        const o = await this.analytics.overview(viewer, access, f);
        return {
          columns: [
            { label: 'Subject', type: 'text' },
            { label: 'Code', type: 'text' },
            { label: 'Students', type: 'number' },
            { label: 'Average score (%)', type: 'percent' },
            { label: 'Pass rate (%)', type: 'percent' },
          ],
          rows: o.subjects.map((s) => [s.name, s.code, s.students, s.averageScore, s.passRate]),
        };
      }
      case 'HISTORY': {
        const h = await this.history.history(viewer, access, { campusId: q.campusId, sectionId: q.sectionId, from: q.from, to: q.to });
        const fees: SheetColumn[] = h.feesVisible
          ? [
              { label: 'Fees billed', type: 'money' },
              { label: 'Fees paid', type: 'money' },
              { label: 'Fees collected (%)', type: 'percent' },
              { label: 'Fees overdue', type: 'money' },
            ]
          : [];
        return {
          columns: [
            { label: 'Date', type: 'date' },
            { label: 'Taken', type: 'text' },
            { label: 'Students', type: 'number' },
            { label: 'Attendance (%)', type: 'percent' },
            { label: 'Average score (%)', type: 'percent' },
            { label: 'Pass rate (%)', type: 'percent' },
            { label: RISK_LEVEL_LABELS.HIGH, type: 'number' },
            { label: RISK_LEVEL_LABELS.MEDIUM, type: 'number' },
            { label: RISK_LEVEL_LABELS.LOW, type: 'number' },
            ...fees,
          ],
          rows: h.points.map((p) => [
            p.date,
            ANALYTICS_SNAPSHOT_SOURCE_LABELS[p.source],
            p.students,
            p.attendance,
            p.averageScore,
            p.passRate,
            p.highRisk,
            p.needsAttention,
            p.onTrack,
            ...(h.feesVisible ? [p.fees?.billed ?? null, p.fees?.paid ?? null, p.fees?.collectionRate ?? null, p.fees?.overdue ?? null] : []),
          ]),
        };
      }
      case 'CAMPUSES': {
        const c = await this.campuses.compare(viewer, access, { academicYearId: q.academicYearId, from: q.from, to: q.to });
        const shown = CAMPUS_COLUMNS.filter((col) => c.available[col.group]);
        return {
          columns: [{ label: 'Campus', type: 'text' }, ...shown.map((col) => ({ label: col.label, type: col.type }))],
          // A figure the viewer may not see at a campus says so; it is never shown as zero.
          rows: c.campuses.map((r) => [r.campus.name, ...shown.map((col) => (r[col.group] === null ? NO_ACCESS : (col.value(r) ?? null)))]),
        };
      }
    }
  }

  async export(viewer: Viewer, access: AccessContext, q: AnalyticsExportInput): Promise<{ filename: string; type: string; data: Buffer }> {
    const scoped = this.viewerFor(viewer, access);
    const { columns, rows } = await this.table(scoped, access, q);
    const today = await orgToday(this.prisma, viewer.scope.organizationId);
    const format: ReportFormat = q.format;
    const label = ANALYTICS_EXPORT_VIEW_LABELS[q.view];
    const filename = `analytics-${q.view.toLowerCase()}-${today}.${format.toLowerCase()}`;
    const file =
      format === 'XLSX'
        ? { filename, type: XLSX_TYPE, data: xlsx(label, columns, rows) }
        : {
            filename,
            type: 'text/csv; charset=utf-8',
            // UTF-8 with a BOM (so Excel reads it correctly) and CRLF line ends, like report exports.
            data: Buffer.from(`\uFEFF${[columns.map((c) => csvCell(c.label)), ...rows.map((r) => r.map(csvCell))].map((l) => l.join(',')).join('\r\n')}\r\n`),
          };
    const filters = Object.fromEntries(Object.entries({ campusId: q.campusId, sectionId: q.sectionId, level: q.level, search: q.search, academicYearId: q.academicYearId, from: q.from, to: q.to }).filter(([, v]) => v !== undefined));
    await this.audit.record({
      action: 'EXPORT',
      module: 'analytics',
      entityType: 'Analytics',
      entityId: q.view,
      campusId: scoped.scope.campusIds.length === 1 ? scoped.scope.campusIds[0]! : null,
      summary: `Exported ${label} as ${REPORT_FORMAT_LABELS[format]} (${rows.length} ${rows.length === 1 ? 'row' : 'rows'})`,
      after: { view: q.view, format, filters },
    });
    return file;
  }
}
