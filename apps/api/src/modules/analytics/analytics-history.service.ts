import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ANALYTICS_SNAPSHOT_HOUR, aggregateStudents, fromCents, toCents, zonedInstant, type AnalyticsSnapshotSource } from '@school/shared';
import type { AnalyticsHistoryQuery, AnalyticsSnapshotInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { addDays, fromDateOnly, toDateOnly } from '../../common/dates.js';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import { RecordScopeService, fullCampusIds, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from '../finance/finance.helpers.js';
import { AnalyticsService } from './analytics.service.js';

const NONE = '00000000-0000-0000-0000-000000000000';
const TICK_MS = 10 * 60_000;
const n = (d: Prisma.Decimal | null | undefined) => (d == null ? null : d.toNumber());
const cents = (d: Prisma.Decimal | null | undefined) => toCents(d == null ? 0 : d.toNumber());
const sectionLabel = (s: { name: string; schoolClass: { name: string } }) => `${s.schoolClass.name} – ${s.name}`;

/** Calendar date (YYYY-MM-DD) of an instant in a time zone. */
function dateIn(timeZone: string, at: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

const POINT_SELECT = {
  snapshotDate: true,
  source: true,
  students: true,
  attendanceRate: true,
  averageScore: true,
  passRate: true,
  highRisk: true,
  needsAttention: true,
  onTrack: true,
  feesBilled: true,
  feesPaid: true,
  feeCollectionRate: true,
  feesOverdue: true,
} as const satisfies Prisma.AnalyticsSnapshotSelect;

/**
 * Analytics history: once a day (from {@link ANALYTICS_SNAPSHOT_HOUR} in the organization's time zone) the figures of
 * every active campus and section are stored, and analytics managers can take today's snapshot at any time. Only
 * totals and averages are stored — never a student's name, id or record. Risk counts leave out the fee factor so
 * that they mean the same to every viewer; fee figures are kept for campus totals and shown only to fee viewers.
 */
@Injectable()
export class AnalyticsHistoryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AnalyticsHistory');
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
    private readonly recordScope: RecordScopeService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    // The same switch as the other timed work (notifications, scheduled reports).
    if (this.env.NOTIFICATIONS_DISPATCH_SECONDS <= 0) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.takeDue();
    } catch (e) {
      this.logger.error(`Daily analytics snapshots failed: ${String(e)}`);
    } finally {
      this.running = false;
    }
  }

  /** Takes the daily snapshot of every active campus whose day has reached the snapshot hour and has none yet. */
  async takeDue(now = new Date()): Promise<number> {
    const orgs = await this.prisma.organization.findMany({ where: { status: 'ACTIVE' }, select: { id: true, timezone: true } });
    let taken = 0;
    for (const org of orgs) {
      const today = dateIn(org.timezone, now);
      if (zonedInstant(today, ANALYTICS_SNAPSHOT_HOUR, org.timezone) > now) continue;
      const campuses = await this.prisma.campus.findMany({
        where: { organizationId: org.id, status: 'ACTIVE', analyticsSnapshots: { none: { snapshotDate: toDateOnly(today), sectionId: null } } },
        select: { id: true },
      });
      for (const c of campuses) {
        try {
          if (await this.snapshot(org.id, c.id, today, 'SCHEDULED', null)) taken++;
        } catch (e) {
          this.logger.warn(`Analytics snapshot of campus ${c.id} failed: ${String(e)}`);
        }
      }
    }
    return taken;
  }

  /** "Take snapshot now": replaces today's figures for the chosen campus, or every campus in view. */
  async takeNow(viewer: Viewer, input: AnalyticsSnapshotInput) {
    const organizationId = viewer.scope.organizationId;
    const allowed = fullCampusIds(viewer.scope);
    if (input.campusId && !allowed.includes(input.campusId)) throw new NotFoundException('Campus not found.');
    const ids = input.campusId ? [input.campusId] : allowed;
    if (!ids.length) throw new ForbiddenException('Taking a snapshot needs campus-wide analytics access.');
    const year = await this.prisma.academicYear.findFirst({ where: { organizationId, isCurrent: true }, select: { id: true } });
    if (!year) throw new BadRequestException('Set a current academic year first.');
    const today = await orgToday(this.prisma, organizationId);
    const campuses = await this.prisma.campus.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const out = [];
    for (const campus of campuses) {
      const rows = await this.snapshot(organizationId, campus.id, today, 'MANUAL', viewer.userId);
      const total = rows ? rows.find((r) => r.sectionId === null) : undefined;
      if (rows && total) {
        await this.audit.record({
          action: 'CREATE',
          module: 'analytics',
          entityType: 'AnalyticsSnapshot',
          entityId: total.id,
          campusId: campus.id,
          summary: `Took the analytics snapshot of ${campus.name} for ${today} (${rows.length - 1} section${rows.length === 2 ? '' : 's'}, ${total.students} students)`,
        });
      }
      out.push({ campus, sections: rows ? rows.length - 1 : 0, students: total?.students ?? 0 });
    }
    return { date: today, campuses: out };
  }

  /**
   * Computes and stores one campus's figures for `date`. A scheduled run leaves an existing snapshot alone; a manual
   * one replaces it. Returns the stored rows, or null when nothing was stored.
   */
  private async snapshot(organizationId: string, campusId: string, date: string, source: AnalyticsSnapshotSource, takenById: string | null) {
    // Full access to this one campus, and fees never count towards the stored risk levels.
    const rs: RecordScope = { organizationId, campusIds: [campusId], fullCampusIds: [campusId], sectionIds: [], ownCampusIds: [], ownUserId: NONE };
    const { year, students } = await this.analytics.assessIn(rs, () => false, { campusId });
    if (!year) return null;

    const [billed, overdue] = await Promise.all([
      this.prisma.feeVoucher.aggregate({ where: { organizationId, campusId, academicYearId: year.id, status: { not: 'CANCELLED' } }, _sum: { netAmount: true, fineAmount: true, paidAmount: true } }),
      this.prisma.feeVoucher.aggregate({
        where: { organizationId, campusId, academicYearId: year.id, status: { in: ['UNPAID', 'PARTIALLY_PAID'] }, dueDate: { lt: toDateOnly(date) } },
        _sum: { netAmount: true, fineAmount: true, paidAmount: true },
      }),
    ]);
    const billedCents = cents(billed._sum.netAmount) + cents(billed._sum.fineAmount);
    const paidCents = cents(billed._sum.paidAmount);
    const overdueCents = cents(overdue._sum.netAmount) + cents(overdue._sum.fineAmount) - cents(overdue._sum.paidAmount);

    const figures = (list: typeof students) => {
      const a = aggregateStudents(list);
      return { students: a.students, attendanceRate: a.attendance, averageScore: a.averageScore, passRate: a.passRate, highRisk: a.highRisk, needsAttention: a.needsAttention, onTrack: a.onTrack };
    };
    const base = { organizationId, campusId, academicYearId: year.id, snapshotDate: toDateOnly(date), source, takenById };
    const bySection = new Map<string, typeof students>();
    for (const s of students) bySection.set(s.section.id, [...(bySection.get(s.section.id) ?? []), s]);
    const data: Prisma.AnalyticsSnapshotCreateManyInput[] = [
      {
        ...base,
        sectionId: null,
        ...figures(students),
        feesBilled: fromCents(billedCents),
        feesPaid: fromCents(paidCents),
        feeCollectionRate: billedCents > 0 ? Math.min(100, Math.round((1000 * paidCents) / billedCents) / 10) : null,
        feesOverdue: fromCents(Math.max(0, overdueCents)),
      },
      ...[...bySection].map(([sectionId, list]) => ({ ...base, sectionId, ...figures(list) })),
    ];

    return this.prisma.$transaction(async (tx) => {
      // One writer per campus at a time, so two API servers never store the same day twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('analytics_snapshot'), hashtext(${campusId}))`;
      const existing = await tx.analyticsSnapshot.count({ where: { campusId, snapshotDate: toDateOnly(date), sectionId: null } });
      if (existing && source === 'SCHEDULED') return null;
      if (existing) await tx.analyticsSnapshot.deleteMany({ where: { campusId, snapshotDate: toDateOnly(date) } });
      return tx.analyticsSnapshot.createManyAndReturn({ data, select: { id: true, sectionId: true, students: true } });
    });
  }

  /** Stored daily figures of a section, or of a campus's totals (campus-wide access only), oldest first. */
  async history(viewer: Viewer, access: AccessContext, q: AnalyticsHistoryQuery) {
    const rs = await this.recordScope.resolve(viewer);
    const organizationId = rs.organizationId;
    const today = await orgToday(this.prisma, organizationId);
    const to = q.to ?? today;
    const from = q.from ?? addDays(to, -364);
    if (from > to) throw new BadRequestException('The end date must be on or after the start date.');
    const range = { gte: toDateOnly(from), lte: toDateOnly(to) };

    let where: Prisma.AnalyticsSnapshotWhereInput;
    let target: { kind: 'campus' | 'section'; campus: { id: string; name: string }; section: { id: string; name: string } | null };
    let feesVisible = false;
    if (q.sectionId) {
      const section = await this.prisma.section.findFirst({
        where: { id: q.sectionId, organizationId, campusId: { in: [...rs.campusIds] } },
        select: { id: true, name: true, campusId: true, schoolClass: { select: { name: true } }, campus: { select: { id: true, name: true } } },
      });
      // Teachers see only their own sections; anything else looks like it doesn't exist.
      if (!section || !RecordScopeService.canAccessSection(rs, section) || (q.campusId && q.campusId !== section.campusId)) throw new NotFoundException('Section not found.');
      where = { sectionId: section.id, snapshotDate: range };
      target = { kind: 'section', campus: section.campus, section: { id: section.id, name: sectionLabel(section) } };
    } else {
      const campusId = q.campusId ?? (rs.campusIds.length === 1 ? rs.campusIds[0] : undefined);
      if (!campusId) throw new BadRequestException('Choose a campus or a section.');
      if (!rs.campusIds.includes(campusId)) throw new NotFoundException('Campus not found.');
      if (!rs.fullCampusIds.includes(campusId)) throw new ForbiddenException('Campus totals need campus-wide analytics access. Choose one of your sections.');
      const campus = await this.prisma.campus.findFirstOrThrow({ where: { id: campusId, organizationId }, select: { id: true, name: true } });
      where = { campusId, sectionId: null, snapshotDate: range };
      target = { kind: 'campus', campus, section: null };
      feesVisible = access.hasAtCampus('fees:view', campusId) && !access.recordLimits('fees:view', [campusId])[campusId];
    }

    const rows = await this.prisma.analyticsSnapshot.findMany({ where: { organizationId, ...where }, select: POINT_SELECT, orderBy: { snapshotDate: 'asc' } });
    return {
      target,
      from,
      to,
      feesVisible,
      points: rows.map((r) => ({
        date: fromDateOnly(r.snapshotDate),
        source: r.source,
        students: r.students,
        attendance: n(r.attendanceRate),
        averageScore: n(r.averageScore),
        passRate: n(r.passRate),
        highRisk: r.highRisk,
        needsAttention: r.needsAttention,
        onTrack: r.onTrack,
        fees: feesVisible && r.feesBilled !== null ? { billed: n(r.feesBilled)!, paid: n(r.feesPaid)!, collectionRate: n(r.feeCollectionRate), overdue: n(r.feesOverdue)! } : null,
      })),
    };
  }
}
