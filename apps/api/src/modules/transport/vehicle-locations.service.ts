import { ConflictException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, UnauthorizedException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { VEHICLE_LOCATION_FUTURE_SECONDS } from '@school/shared';
import { vehicleLocationPushSchema, type TrackingDeviceInput } from '@school/validation';
import { ZodValidationPipe } from '../../common/zod.js';
import { ENV, type Env } from '../../config/env.js';
import { present } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { generateToken, hashToken } from '../auth/crypto.js';
import { financeCampuses as campusesIn } from '../finance/finance.helpers.js';

export interface LastLocation {
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  recordedAt: Date;
}

const TRACKER_SELECT = { id: true, name: true, createdAt: true, lastSeenAt: true, revokedAt: true, createdBy: { select: { id: true, firstName: true, lastName: true } } } as const;
const TOKEN_PREFIX = 'vt_';

/**
 * Generic vehicle tracking: a device (GPS tracker or phone app) registered to a vehicle sends its positions with a
 * secret token. Tokens are shown once and stored as SHA-256 digests; revoked tokens stop working at once. Positions are
 * append-only and kept for VEHICLE_LOCATION_RETENTION_DAYS.
 */
@Injectable()
export class VehicleLocationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('VehicleLocations');
  private timer: NodeJS.Timeout | undefined;
  /** Requests per device in the current minute (in memory, like the other rate limits). */
  private readonly hits = new Map<string, { minute: number; count: number }>();

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.cleanup().catch((e: unknown) => this.logger.error(`Cleanup failed: ${String(e)}`)), 3_600_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ── Devices (staff) ─────────────────────────────────────────────────────────

  private async vehicle(scope: DataScope, id: string) {
    const v = await this.prisma.transportVehicle.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, select: { id: true, campusId: true, registrationNumber: true } });
    if (!v) throw new NotFoundException('Vehicle not found.');
    return v;
  }

  async trackers(scope: DataScope, vehicleId: string) {
    await this.vehicle(scope, vehicleId);
    const [items, last] = await Promise.all([
      this.prisma.vehicleTracker.findMany({ where: { vehicleId }, select: TRACKER_SELECT, orderBy: { createdAt: 'desc' } }),
      this.lastLocations([vehicleId]),
    ]);
    return { items, lastLocation: present(last.get(vehicleId) ?? null) };
  }

  /** Registers a device. The token is returned only here; afterwards only its digest exists. */
  async addTracker(scope: DataScope, userId: string, vehicleId: string, input: TrackingDeviceInput) {
    const v = await this.vehicle(scope, vehicleId);
    const token = `${TOKEN_PREFIX}${generateToken(32)}`;
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.vehicleTracker.create({ data: { organizationId: scope.organizationId, campusId: v.campusId, vehicleId, name: input.name, tokenHash: hashToken(token), createdById: userId }, select: TRACKER_SELECT });
      await this.audit.record({ action: 'CREATE', module: 'transport', entityType: 'VehicleTracker', entityId: t.id, campusId: v.campusId, summary: `Registered tracking device “${t.name}” for ${v.registrationNumber}` }, tx);
      return { ...t, token };
    });
  }

  async revokeTracker(scope: DataScope, id: string) {
    const t = await this.prisma.vehicleTracker.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, select: { id: true, name: true, campusId: true, vehicle: { select: { registrationNumber: true } } } });
    if (!t) throw new NotFoundException('Tracking device not found.');
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.vehicleTracker.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (!count) throw new ConflictException('This device was already revoked.');
      await this.audit.record({ action: 'REVOKE', module: 'transport', entityType: 'VehicleTracker', entityId: id, campusId: t.campusId, summary: `Revoked tracking device “${t.name}” of ${t.vehicle.registrationNumber}` }, tx);
    });
  }

  /** The latest position of each vehicle (one indexed lookup per vehicle). */
  async lastLocations(vehicleIds: readonly string[]): Promise<Map<string, LastLocation>> {
    const out = new Map<string, LastLocation>();
    if (!vehicleIds.length) return out;
    const rows = await this.prisma.$queryRaw<{ vehicle_id: string; latitude: string; longitude: string; speed_kmh: string | null; recorded_at: Date }[]>`
      SELECT v.id AS vehicle_id, l.latitude, l.longitude, l.speed_kmh, l.recorded_at
      FROM unnest(${[...vehicleIds]}::uuid[]) AS v(id)
      CROSS JOIN LATERAL (
        SELECT latitude, longitude, speed_kmh, recorded_at FROM vehicle_locations WHERE vehicle_id = v.id ORDER BY recorded_at DESC LIMIT 1
      ) l`;
    for (const r of rows) out.set(r.vehicle_id, { latitude: Number(r.latitude), longitude: Number(r.longitude), speedKmh: r.speed_kmh === null ? null : Number(r.speed_kmh), recordedAt: r.recorded_at });
    return out;
  }

  // ── Device push (token auth) ────────────────────────────────────────────────

  /** The token is checked before the body, so unknown callers learn nothing about the format. */
  async push(authorization: string | undefined, body: unknown) {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1];
    if (!token?.startsWith(TOKEN_PREFIX)) throw new UnauthorizedException('Send the device token as "Authorization: Bearer <token>".');
    const tracker = await this.prisma.vehicleTracker.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true, organizationId: true, vehicleId: true, revokedAt: true } });
    if (!tracker || tracker.revokedAt) throw new UnauthorizedException('This device token is not valid or was revoked.');
    this.limit(tracker.id);
    const points = new ZodValidationPipe(vehicleLocationPushSchema).transform(body);
    const now = Date.now();
    const oldest = now - this.env.VEHICLE_LOCATION_RETENTION_DAYS * 86_400_000;
    const newest = now + VEHICLE_LOCATION_FUTURE_SECONDS * 1000;
    const rows = points.map((p, i) => {
      const at = Date.parse(p.recordedAt);
      if (at > newest) throw new HttpException({ statusCode: 400, error: 'Bad Request', message: 'A position is timestamped in the future. Check the device clock.', issues: [{ path: `points.${i}.recordedAt`, message: 'In the future' }] }, HttpStatus.BAD_REQUEST);
      if (at < oldest) throw new HttpException({ statusCode: 400, error: 'Bad Request', message: `Positions older than ${this.env.VEHICLE_LOCATION_RETENTION_DAYS} days are not kept.`, issues: [{ path: `points.${i}.recordedAt`, message: 'Too old' }] }, HttpStatus.BAD_REQUEST);
      return { organizationId: tracker.organizationId, vehicleId: tracker.vehicleId, trackerId: tracker.id, latitude: p.latitude, longitude: p.longitude, speedKmh: p.speedKmh ?? null, heading: p.heading ?? null, accuracyM: p.accuracyM ?? null, recordedAt: new Date(at) };
    });
    await this.prisma.$transaction([this.prisma.vehicleLocation.createMany({ data: rows }), this.prisma.vehicleTracker.update({ where: { id: tracker.id }, data: { lastSeenAt: new Date(now) } })]);
    return { accepted: rows.length };
  }

  private limit(trackerId: string) {
    const minute = Math.floor(Date.now() / 60_000);
    const h = this.hits.get(trackerId);
    if (!h || h.minute !== minute) {
      this.hits.set(trackerId, { minute, count: 1 });
      if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.minute !== minute) this.hits.delete(k);
      return;
    }
    if (++h.count > this.env.VEHICLE_LOCATION_RATE_PER_MINUTE) throw new HttpException('This device is sending too often. Send at most one request every few seconds.', HttpStatus.TOO_MANY_REQUESTS);
  }

  /** Deletes positions older than the retention period. Returns how many were removed. */
  async cleanup(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.env.VEHICLE_LOCATION_RETENTION_DAYS * 86_400_000);
    const { count } = await this.prisma.vehicleLocation.deleteMany({ where: { recordedAt: { lt: cutoff } } });
    if (count) this.logger.log(`Removed ${count} vehicle positions older than ${this.env.VEHICLE_LOCATION_RETENTION_DAYS} days`);
    return count;
  }
}
