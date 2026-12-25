import { HttpException, Inject, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { REPORT_HOUR, nextReportDate, rollReportFilters, zonedInstant, type ReportDatasetKey, type ReportFrequency } from '@school/shared';
import type { ReportScheduleInput } from '@school/validation';
import { todayIn } from '../../common/dates.js';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import { AccessService } from '../access/access.service.js';
import type { Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../auth/mail.service.js';
import { ReportsService } from './reports.service.js';

const MAX_ATTEMPTS = 3;
const RETRY_MS = 10 * 60_000;
const SELECT = { reportId: true, frequency: true, onDay: true, format: true, nextRunAt: true, lastSentAt: true, lastError: true } as const;

/**
 * Emails saved reports on a schedule. A report goes only to the person who scheduled it and is built with the permissions
 * they hold at that moment, so losing access also stops the emails from showing that data. Each run is claimed with a
 * conditional update, so several API servers never send it twice.
 */
@Injectable()
export class ReportSchedulesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ReportSchedules');
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly accessService: AccessService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    // One switch for all timed work: the notification dispatcher uses the same setting.
    if (this.env.NOTIFICATIONS_DISPATCH_SECONDS <= 0) return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async mine(viewer: Viewer) {
    const items = await this.prisma.reportSchedule.findMany({ where: { organizationId: viewer.scope.organizationId, userId: viewer.userId }, select: SELECT });
    return { emailReady: this.env.MAIL_TRANSPORT === 'smtp', items };
  }

  async save(viewer: Viewer, access: AccessContext, reportId: string, input: ReportScheduleInput) {
    const { organizationId } = viewer.scope;
    const report = await this.reports.get(viewer, access, reportId);
    const { timezone } = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    const data = { ...input, nextRunAt: this.next(input.frequency, input.onDay, timezone), attempts: 0, lastError: null };
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.reportSchedule.upsert({ where: { reportId_userId: { reportId, userId: viewer.userId } }, create: { organizationId, reportId, userId: viewer.userId, ...data }, update: data, select: SELECT });
      await this.audit.record({ action: 'UPDATE', module: 'reports', entityType: 'ReportDefinition', entityId: reportId, summary: `Scheduled report ${report.name} (${input.frequency.toLowerCase()})` }, tx);
      return s;
    });
  }

  async remove(viewer: Viewer, reportId: string) {
    const { count } = await this.prisma.reportSchedule.deleteMany({ where: { reportId, userId: viewer.userId } });
    if (!count) throw new NotFoundException('This report is not scheduled.');
  }

  private next(frequency: ReportFrequency, onDay: number | null, timezone: string): Date {
    return zonedInstant(nextReportDate(frequency, onDay, todayIn(timezone)), REPORT_HOUR, timezone);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.sendDue();
    } catch (e) {
      this.logger.error(`Scheduled reports failed: ${String(e)}`);
    } finally {
      this.running = false;
    }
  }

  /** Sends every report that is due; returns how many went out. */
  async sendDue(now = new Date()): Promise<number> {
    const due = await this.prisma.reportSchedule.findMany({
      where: { nextRunAt: { lte: now } },
      include: { organization: { select: { timezone: true, name: true, status: true } }, user: { select: { id: true, email: true, firstName: true, lastName: true, status: true, deletedAt: true, organizationId: true, isPlatformAdmin: true } } },
      orderBy: { nextRunAt: 'asc' },
      take: 50,
    });
    let sent = 0;
    for (const s of due) {
      const { timezone } = s.organization;
      const next = this.next(s.frequency, s.onDay, timezone);
      const claimed = await this.prisma.reportSchedule.updateMany({ where: { id: s.id, nextRunAt: s.nextRunAt }, data: { nextRunAt: next } });
      if (!claimed.count) continue;
      if (s.user.status !== 'ACTIVE' || s.user.deletedAt || s.organization.status !== 'ACTIVE') continue;
      try {
        const access = await this.accessService.buildContext(s.user, s.organizationId);
        const scope = access.resolveScope('reports:export', 'all');
        if (!scope) throw new NotFoundException('You no longer have permission to export reports.');
        const viewer: Viewer = { scope, userId: s.userId };
        const report = await this.reports.get(viewer, access, s.reportId);
        const file = await this.reports.file(
          viewer,
          access,
          {
            dataset: report.dataset as ReportDatasetKey,
            columns: report.columns,
            filters: rollReportFilters(report.filters as Record<string, string>, s.frequency, todayIn(timezone)),
            sortBy: report.sortBy,
            sortOrder: report.sortOrder === 'desc' ? 'desc' : 'asc',
            format: s.format,
          },
          report.name,
        );
        await this.mail.send({
          to: s.user.email,
          subject: `${report.name} – ${s.organization.name}`,
          text: `Hello ${s.user.firstName},\n\nYour scheduled report “${report.name}” is attached (${file.rows} ${file.rows === 1 ? 'row' : 'rows'}).\n\nTo change or stop these emails, open Reports: ${this.env.APP_URL}/reports`,
          attachments: [{ filename: file.filename, content: file.data, contentType: file.type }],
        });
        await this.prisma.reportSchedule.updateMany({ where: { id: s.id }, data: { attempts: 0, lastSentAt: new Date(), lastError: null } });
        await this.audit.record({ action: 'EXPORT', module: 'reports', entityType: 'ReportDefinition', entityId: s.reportId, organizationId: s.organizationId, actorUserId: s.userId, actorName: `${s.user.firstName} ${s.user.lastName}`, summary: `Emailed scheduled report ${report.name} (${file.rows} rows)` });
        sent++;
      } catch (e) {
        // A refusal (lost permission, broken filter) won't change in ten minutes; a mail or database problem may.
        const final = e instanceof HttpException || s.attempts + 1 >= MAX_ATTEMPTS;
        const message = e instanceof Error ? e.message : String(e);
        this.logger.warn(`Scheduled report ${s.id} failed: ${message}`);
        await this.prisma.reportSchedule.updateMany({
          where: { id: s.id, nextRunAt: next },
          data: { lastError: (e instanceof HttpException ? message : 'The email could not be sent.').slice(0, 300), attempts: final ? 0 : s.attempts + 1, ...(final ? {} : { nextRunAt: new Date(now.getTime() + RETRY_MS) }) },
        });
      }
    }
    return sent;
  }
}
