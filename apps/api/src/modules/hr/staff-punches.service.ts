import { randomUUID } from 'node:crypto';
import { ConflictException, HttpException, HttpStatus, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PUNCH_CLOCK_SKEW_MS, attendanceFromPunches, parsePunchTimestamp, resolvePunch } from '@school/shared';
import {
  devicePunchesSchema,
  punchRowSchema,
  type AttendanceDeviceInput,
  type AttendanceDeviceListQuery,
  type PunchImportInput,
  type PunchListQuery,
  type StaffClockSettingsInput,
} from '@school/validation';
import { ENV, type Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { ZodValidationPipe, formatZodIssues } from '../../common/zod.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { generateToken, hashToken } from '../auth/crypto.js';
import { EMPLOYEE_BRIEF, assertHrCampus, employedRange, hrCampuses, loadCalendar, workingDatesIn } from './hr.helpers.js';
import { payrollLocked } from './staff-attendance.service.js';

type Db = Prisma.TransactionClient;

/** First key of the advisory lock that turns one campus's punches into attendance one batch at a time. */
const PUNCH_LOCK = 7302;
const devicePunches = new ZodValidationPipe(devicePunchesSchema);
const normalizeNumber = (v: string) => v.trim().toUpperCase();

export type PunchRowError = { row: number; field: string | null; message: string };

/** A punch ready to store: the employee, the moment, and the organization's local date and time. */
interface ResolvedPunch {
  employeeId: string;
  instant: Date;
  date: string;
  time: string;
}

/** What happened to each employee-day touched by a batch of punches. */
export interface PunchDaySummary {
  /** New attendance records from punches. */
  created: number;
  /** Records from earlier punches brought up to date. */
  updated: number;
  /** Marked by hand: never overwritten. */
  kept: number;
  /** Approved full-day leave: left alone. */
  onLeave: number;
  /** Weekly days off and holidays: punches kept, no attendance. */
  notWorkingDay: number;
  /** The month's payroll is finalized: punches kept, attendance locked. */
  locked: number;
  /** Not employed that day, or suspended. */
  notOnRoll: number;
}

const DEVICE_SELECT = {
  id: true,
  campusId: true,
  name: true,
  location: true,
  createdAt: true,
  lastSeenAt: true,
  revokedAt: true,
  campus: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  revokedBy: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { punches: true } },
} as const satisfies Prisma.AttendanceDeviceSelect;

const PUNCH_SELECT = {
  id: true,
  campusId: true,
  punchedAt: true,
  localDate: true,
  localTime: true,
  source: true,
  createdAt: true,
  employee: { select: EMPLOYEE_BRIEF },
  device: { select: { id: true, name: true } },
  importedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.AttendancePunchSelect;

/**
 * Biometric and card-reader attendance. Punches arrive from a registered device (pushed with its token) or from a
 * device's exported file, are stored raw and append-only, and turn into daily staff attendance: the first punch
 * of a working day is the check-in, on time up to the campus start time plus grace and late after it. Marks made
 * by hand are never overwritten, days of approved full-day leave are left alone, and a finalized month is locked.
 */
@Injectable()
export class StaffPunchesService {
  /** Requests per device in the current minute (in memory, like the other rate limits). */
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ── When staff are due (per campus) ────────────────────────────────────────

  async clockSettings(scope: DataScope, access: AccessContext, campusId: string) {
    assertHrCampus(scope, campusId);
    const s = await this.prisma.staffClockSettings.findUnique({ where: { campusId }, include: { updatedBy: { select: { id: true, firstName: true, lastName: true } } } });
    return {
      campusId,
      configured: s !== null,
      startTime: s?.startTime ?? null,
      graceMinutes: s?.graceMinutes ?? null,
      updatedAt: s?.updatedAt ?? null,
      updatedBy: s?.updatedBy ?? null,
      canConfigure: access.hasAtCampus('staff_attendance:configure', campusId),
    };
  }

  async saveClockSettings(scope: DataScope, user: AuthenticatedUser, input: StaffClockSettingsInput) {
    assertHrCampus(scope, input.campusId);
    const before = await this.prisma.staffClockSettings.findUnique({ where: { campusId: input.campusId }, select: { startTime: true, graceMinutes: true } });
    const data = { startTime: input.startTime, graceMinutes: input.graceMinutes, updatedById: user.id };
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.staffClockSettings.upsert({ where: { campusId: input.campusId }, create: { campusId: input.campusId, organizationId: scope.organizationId, ...data }, update: data });
      await this.audit.record(
        {
          action: before ? 'UPDATE' : 'CREATE',
          module: 'staff_attendance',
          entityType: 'StaffClockSettings',
          entityId: input.campusId,
          campusId: input.campusId,
          summary: `Staff are due at ${input.startTime} with ${input.graceMinutes} minutes' grace`,
          before,
          after: { startTime: s.startTime, graceMinutes: s.graceMinutes },
        },
        tx,
      );
      return { campusId: s.campusId, configured: true, startTime: s.startTime, graceMinutes: s.graceMinutes, updatedAt: s.updatedAt };
    });
  }

  private async clockRule(db: Db, campusId: string) {
    const s = await db.staffClockSettings.findUnique({ where: { campusId }, select: { startTime: true, graceMinutes: true } });
    if (!s) throw new ConflictException('Set when staff are due at this campus (start time and grace minutes) before using punches.');
    return s;
  }

  // ── Devices ────────────────────────────────────────────────────────────────

  private deviceView(access: AccessContext, d: Prisma.AttendanceDeviceGetPayload<{ select: typeof DEVICE_SELECT }>) {
    const { _count, ...rest } = d;
    return { ...rest, punches: _count.punches, isActive: d.revokedAt === null, canRevoke: d.revokedAt === null && access.hasAtCampus('staff_attendance:configure', d.campusId) };
  }

  async listDevices(scope: DataScope, access: AccessContext, q: AttendanceDeviceListQuery) {
    const where: Prisma.AttendanceDeviceWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: hrCampuses(scope, q.campusId) },
      ...(q.isActive !== undefined ? { revokedAt: q.isActive ? null : { not: null } } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { location: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.attendanceDevice.findMany({ where, select: DEVICE_SELECT, orderBy: orderByFor(q, ['name', 'createdAt', 'lastSeenAt'], [{ name: 'asc' }, { createdAt: 'asc' }]), ...pageArgs(q) }),
      this.prisma.attendanceDevice.count({ where }),
    ]);
    return paginated(present(items.map((d) => this.deviceView(access, d))), total, q);
  }

  /** Registers a device and returns its token once; only a SHA-256 digest of it is stored. */
  async registerDevice(scope: DataScope, access: AccessContext, user: AuthenticatedUser, input: AttendanceDeviceInput) {
    assertHrCampus(scope, input.campusId);
    await this.clockRule(this.prisma, input.campusId);
    const token = `dvc_${generateToken(32)}`;
    return this.prisma.$transaction(async (tx) => {
      const d = await tx.attendanceDevice.create({
        data: { organizationId: scope.organizationId, campusId: input.campusId, name: input.name, location: input.location, tokenHash: hashToken(token), createdById: user.id },
        select: DEVICE_SELECT,
      });
      // The token itself is never logged or audited.
      await this.audit.record({ action: 'CREATE', module: 'staff_attendance', entityType: 'AttendanceDevice', entityId: d.id, campusId: d.campusId, summary: `Registered attendance device ${d.name}` }, tx);
      return { device: present(this.deviceView(access, d)), token };
    });
  }

  async revokeDevice(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string) {
    const d = await this.prisma.attendanceDevice.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } }, select: DEVICE_SELECT });
    if (!d) throw new NotFoundException('Device not found.');
    if (d.revokedAt) throw new ConflictException('This device is already revoked.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.attendanceDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date(), revokedById: user.id } });
      if (!count) throw new ConflictException('This device is already revoked.');
      this.windows.delete(id);
      await this.audit.record({ action: 'REVOKE', module: 'staff_attendance', entityType: 'AttendanceDevice', entityId: id, campusId: d.campusId, summary: `Revoked attendance device ${d.name}` }, tx);
      return present(this.deviceView(access, await tx.attendanceDevice.findUniqueOrThrow({ where: { id }, select: DEVICE_SELECT })));
    });
  }

  // ── Punches ────────────────────────────────────────────────────────────────

  async listPunches(scope: DataScope, q: PunchListQuery) {
    const where: Prisma.AttendancePunchWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: hrCampuses(scope, q.campusId) },
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.deviceId ? { deviceId: q.deviceId } : {}),
      ...(q.date ? { localDate: toDateOnly(q.date) } : {}),
      ...(q.search ? { employee: { OR: [{ firstName: { contains: q.search, mode: 'insensitive' } }, { lastName: { contains: q.search, mode: 'insensitive' } }, { employeeNumber: { contains: q.search, mode: 'insensitive' } }] } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.attendancePunch.findMany({ where, select: PUNCH_SELECT, orderBy: orderByFor(q, ['punchedAt', 'createdAt'], [{ punchedAt: 'desc' }, { id: 'asc' }]), ...pageArgs(q) }),
      this.prisma.attendancePunch.count({ where }),
    ]);
    return paginated(present(items.map((p) => ({ ...p, localDate: fromDateOnly(p.localDate) }))), total, q);
  }

  /** Employees of a campus by employee number (case-insensitive), as enrolled on the devices. */
  private async employeesByNumber(campusId: string, organizationId: string) {
    const rows = await this.prisma.employee.findMany({ where: { organizationId, campusId }, select: { id: true, employeeNumber: true } });
    return new Map(rows.map((e) => [normalizeNumber(e.employeeNumber), e.id]));
  }

  private async timeZone(organizationId: string) {
    return (await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } }))?.timezone ?? 'UTC';
  }

  /** Reads one punch, or explains what is wrong with it. */
  private resolve(raw: { employeeNumber: string; timestamp: string }, employees: Map<string, string>, timeZone: string, now: number): ResolvedPunch | { field: string; message: string } {
    const employeeId = employees.get(normalizeNumber(raw.employeeNumber));
    if (!employeeId) return { field: 'employeeNumber', message: `No employee ${raw.employeeNumber} at this campus` };
    const parsed = parsePunchTimestamp(raw.timestamp)!;
    const r = resolvePunch(parsed, timeZone);
    if (r.instant.getTime() > now + PUNCH_CLOCK_SKEW_MS) return { field: 'timestamp', message: 'The punch is in the future; check the device clock' };
    return { employeeId, ...r };
  }

  /** Punches already stored for these employees and moments (`employeeId|epoch ms`). */
  private async storedKeys(db: Db, punches: ResolvedPunch[]): Promise<Set<string>> {
    if (!punches.length) return new Set();
    const times = punches.map((p) => p.instant.getTime());
    const rows = await db.attendancePunch.findMany({
      where: { employeeId: { in: [...new Set(punches.map((p) => p.employeeId))] }, punchedAt: { gte: new Date(Math.min(...times)), lte: new Date(Math.max(...times)) } },
      select: { employeeId: true, punchedAt: true },
    });
    return new Set(rows.map((r) => `${r.employeeId}|${r.punchedAt.getTime()}`));
  }

  /**
   * Stores new punches (duplicates of stored ones, or repeated in the batch, are skipped) and brings the attendance
   * of every employee-day they touch up to date. One batch per campus at a time.
   */
  private async ingest(tx: Db, organizationId: string, campusId: string, punches: ResolvedPunch[], by: { deviceId: string } | { importedById: string }) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PUNCH_LOCK}::int, hashtext(${campusId}))`;
    const stored = await this.storedKeys(tx, punches);
    const fresh = new Map<string, ResolvedPunch>();
    for (const p of punches) {
      const key = `${p.employeeId}|${p.instant.getTime()}`;
      if (!stored.has(key) && !fresh.has(key)) fresh.set(key, p);
    }
    const source = 'deviceId' in by ? ('DEVICE' as const) : ('IMPORT' as const);
    const { count } = await tx.attendancePunch.createMany({
      data: [...fresh.values()].map((p) => ({
        organizationId,
        campusId,
        employeeId: p.employeeId,
        punchedAt: p.instant,
        localDate: toDateOnly(p.date),
        localTime: p.time,
        source,
        deviceId: 'deviceId' in by ? by.deviceId : null,
        importedById: 'importedById' in by ? by.importedById : null,
      })),
      skipDuplicates: true,
    });
    const days = new Map<string, { employeeId: string; date: string }>();
    for (const p of fresh.values()) days.set(`${p.employeeId}|${p.date}`, { employeeId: p.employeeId, date: p.date });
    const summary = await this.applyDays(tx, organizationId, campusId, [...days.values()], 'deviceId' in by ? { markedById: null, deviceId: by.deviceId } : { markedById: by.importedById, deviceId: null });
    return { stored: count, duplicates: punches.length - count, days: summary };
  }

  /** Turns each employee-day's punches into its attendance record, following the rules in the class comment. */
  private async applyDays(tx: Db, organizationId: string, campusId: string, keys: { employeeId: string; date: string }[], marker: { markedById: string | null; deviceId: string | null }): Promise<PunchDaySummary> {
    const summary: PunchDaySummary = { created: 0, updated: 0, kept: 0, onLeave: 0, notWorkingDay: 0, locked: 0, notOnRoll: 0 };
    if (!keys.length) return summary;
    const rule = await this.clockRule(tx, campusId);
    const dates = keys.map((k) => k.date).sort();
    const range = { startDate: dates[0]!, endDate: dates[dates.length - 1]! };
    const employeeIds = [...new Set(keys.map((k) => k.employeeId))];
    const [cal, employees, leave, existing, punches] = await Promise.all([
      loadCalendar(tx, organizationId, campusId, range),
      tx.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, status: true, joinDate: true, leftOn: true } }),
      tx.leaveRequest.findMany({
        where: { employeeId: { in: employeeIds }, status: 'APPROVED', startDate: { lte: toDateOnly(range.endDate) }, endDate: { gte: toDateOnly(range.startDate) } },
        select: { employeeId: true, startDate: true, endDate: true, isHalfDay: true },
      }),
      tx.staffAttendance.findMany({ where: { employeeId: { in: employeeIds }, date: { gte: toDateOnly(range.startDate), lte: toDateOnly(range.endDate) } }, select: { employeeId: true, date: true, source: true } }),
      tx.attendancePunch.findMany({ where: { employeeId: { in: employeeIds }, localDate: { gte: toDateOnly(range.startDate), lte: toDateOnly(range.endDate) } }, select: { employeeId: true, localDate: true, localTime: true } }),
    ]);
    const working = new Set(workingDatesIn(range, cal));
    const locked = new Map<string, boolean>();
    for (const month of new Set(dates.map((d) => d.slice(0, 7)))) locked.set(month, await payrollLocked(tx, campusId, month));
    const employeeOf = new Map(employees.map((e) => [e.id, e]));
    const sourceOf = new Map(existing.map((a) => [`${a.employeeId}|${fromDateOnly(a.date)}`, a.source]));
    const timesOf = new Map<string, string[]>();
    for (const p of punches) {
      const key = `${p.employeeId}|${fromDateOnly(p.localDate)}`;
      timesOf.set(key, [...(timesOf.get(key) ?? []), p.localTime]);
    }

    for (const { employeeId, date } of keys) {
      const key = `${employeeId}|${date}`;
      const e = employeeOf.get(employeeId);
      if (!working.has(date)) summary.notWorkingDay += 1;
      else if (locked.get(date.slice(0, 7))) summary.locked += 1;
      else if (!e || e.status === 'SUSPENDED' || !employedRange(e, { startDate: date, endDate: date })) summary.notOnRoll += 1;
      else if (sourceOf.get(key) === 'MANUAL') summary.kept += 1;
      else {
        const covering = leave.filter((l) => l.employeeId === employeeId && fromDateOnly(l.startDate) <= date && date <= fromDateOnly(l.endDate));
        if (covering.some((l) => !l.isHalfDay)) {
          summary.onLeave += 1;
          continue;
        }
        const day = attendanceFromPunches(timesOf.get(key) ?? [], rule, covering.length > 0)!;
        // Never overwrites a record marked by hand, even one saved a moment ago.
        const rows = await tx.$queryRaw<{ inserted: boolean }[]>`
          INSERT INTO "staff_attendance" ("id", "organization_id", "campus_id", "employee_id", "date", "status", "check_in", "check_out", "marked_by_id", "source", "device_id", "updated_at")
          VALUES (${randomUUID()}::uuid, ${organizationId}::uuid, ${campusId}::uuid, ${employeeId}::uuid, ${date}::date, ${day.status}::"StaffAttendanceStatus", ${day.checkIn}, ${day.checkOut},
                  ${marker.markedById}::uuid, 'DEVICE', ${marker.deviceId}::uuid, now())
          ON CONFLICT ("employee_id", "date") DO UPDATE SET
            "status" = EXCLUDED."status", "check_in" = EXCLUDED."check_in", "check_out" = EXCLUDED."check_out",
            "marked_by_id" = EXCLUDED."marked_by_id", "device_id" = EXCLUDED."device_id", "updated_at" = now()
          WHERE "staff_attendance"."source" = 'DEVICE'
          RETURNING (xmax = 0) AS "inserted"`;
        if (!rows.length) summary.kept += 1;
        else if (rows[0]!.inserted) summary.created += 1;
        else summary.updated += 1;
      }
    }
    return summary;
  }

  /**
   * Imports a device's exported punches (employee number + timestamp per row). Every row is checked first; with a
   * dry run, or when any row is wrong, nothing is saved. Timestamps without an offset are the organization's time.
   */
  async importPunches(scope: DataScope, user: AuthenticatedUser, input: PunchImportInput) {
    assertHrCampus(scope, input.campusId);
    await this.clockRule(this.prisma, input.campusId);
    const [employees, timeZone] = await Promise.all([this.employeesByNumber(input.campusId, scope.organizationId), this.timeZone(scope.organizationId)]);
    const now = Date.now();
    const errors: PunchRowError[] = [];
    const valid: ResolvedPunch[] = [];
    input.rows.forEach((raw, index) => {
      const row = index + 1;
      const parsed = punchRowSchema.safeParse(
        Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined])),
      );
      if (!parsed.success) {
        for (const issue of formatZodIssues(parsed.error)) errors.push({ row, field: issue.path || null, message: issue.message });
        return;
      }
      const r = this.resolve(parsed.data, employees, timeZone, now);
      if ('message' in r) errors.push({ row, ...r });
      else valid.push(r);
    });
    const stored = await this.storedKeys(this.prisma, valid);
    const distinct = new Set(valid.map((p) => `${p.employeeId}|${p.instant.getTime()}`));
    const summary = {
      totalRows: input.rows.length,
      validRows: valid.length,
      failedRows: new Set(errors.map((e) => e.row)).size,
      errors: errors.slice(0, 1000),
      /** Punches that would be new: not stored yet and not repeated in the file. */
      newPunches: [...distinct].filter((k) => !stored.has(k)).length,
      days: null as PunchDaySummary | null,
    };
    if (input.dryRun) return { ...summary, dryRun: true, imported: 0, duplicates: valid.length - summary.newPunches, jobId: null };

    const job = (status: 'COMPLETED' | 'FAILED', importedRows: number) => ({
      organizationId: scope.organizationId,
      campusId: input.campusId,
      type: 'staff_punches',
      fileName: input.fileName,
      totalRows: input.rows.length,
      importedRows,
      failedRows: summary.failedRows,
      status,
      errors: summary.errors,
      createdById: user.id,
    });
    if (errors.length) {
      const failed = await this.prisma.importJob.create({ data: job('FAILED', 0), select: { id: true } });
      return { ...summary, dryRun: false, imported: 0, duplicates: 0, jobId: failed.id };
    }
    return this.prisma.$transaction(
      async (tx) => {
        const r = await this.ingest(tx, scope.organizationId, input.campusId, valid, { importedById: user.id });
        const created = await tx.importJob.create({ data: job('COMPLETED', r.stored), select: { id: true } });
        await this.audit.record(
          {
            action: 'IMPORT',
            module: 'staff_attendance',
            entityType: 'ImportJob',
            entityId: created.id,
            campusId: input.campusId,
            summary: `Imported ${r.stored} punches from ${input.fileName} (${r.duplicates} already stored): ${r.days.created} days added, ${r.days.updated} updated, ${r.days.kept} marked by hand kept`,
            after: r.days,
          },
          tx,
        );
        return { ...summary, dryRun: false, imported: r.stored, duplicates: r.duplicates, days: r.days, jobId: created.id };
      },
      { timeout: 180_000, maxWait: 10_000 },
    );
  }

  /** At most `DEVICE_RATE_LIMIT_PER_MINUTE` pushes per device each minute. */
  private throttle(deviceId: string) {
    const now = Date.now();
    const w = this.windows.get(deviceId);
    if (!w || now - w.start >= 60_000) {
      this.windows.set(deviceId, { start: now, count: 1 });
      return;
    }
    w.count += 1;
    if (w.count > this.env.DEVICE_RATE_LIMIT_PER_MINUTE) throw new HttpException('Too many requests from this device. Wait a minute and send the punches again.', HttpStatus.TOO_MANY_REQUESTS);
  }

  /**
   * Punches pushed by a registered device, authenticated by its token (`Authorization: Bearer <token>`). Punches of
   * unknown employees or from the future are reported back and not stored; duplicates are skipped, so a device may
   * safely send the same punches again.
   */
  async pushFromDevice(authorization: string | undefined, body: unknown) {
    const token = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException('Send the device token as "Authorization: Bearer <token>".');
    const device = await this.prisma.attendanceDevice.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true, organizationId: true, campusId: true, revokedAt: true } });
    if (!device || device.revokedAt) throw new UnauthorizedException('Unknown or revoked device token.');
    this.throttle(device.id);
    const input = devicePunches.transform(body);
    await this.clockRule(this.prisma, device.campusId);
    const [employees, timeZone] = await Promise.all([this.employeesByNumber(device.campusId, device.organizationId), this.timeZone(device.organizationId)]);
    const now = Date.now();
    const valid: ResolvedPunch[] = [];
    const rejected: { index: number; employeeNumber: string; reason: string }[] = [];
    input.punches.forEach((p, index) => {
      const r = this.resolve(p, employees, timeZone, now);
      if ('message' in r) rejected.push({ index, employeeNumber: p.employeeNumber, reason: r.message });
      else valid.push(r);
    });
    const result = await this.prisma.$transaction(async (tx) => {
      const r = await this.ingest(tx, device.organizationId, device.campusId, valid, { deviceId: device.id });
      await tx.attendanceDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
      return r;
    });
    return { received: input.punches.length, stored: result.stored, duplicates: result.duplicates, rejected, days: result.days };
  }
}
