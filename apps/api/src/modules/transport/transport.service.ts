import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TRANSPORT_DIRECTION_LABELS, csvCell, employeeName, monthRange } from '@school/shared';
import type { AllocationInput, AllocationListQuery, EndAllocationInput, RouteInput, TransportListQuery, TransportSettingsInput, UpdateRouteInput, UpdateVehicleInput, VehicleInput } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { addDays, fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { VehicleLocationsService } from './vehicle-locations.service.js';
import { STUDENT_BRIEF, assertCampus, financeCampuses as campusesIn, orgToday } from '../finance/finance.helpers.js';

type Db = Prisma.TransactionClient;

export interface TransportFare {
  feeHeadId: string;
  description: string;
  amount: number;
}

/**
 * Bus fares to put on a month's fee vouchers, by student: everyone with a seat on any day of the month pays the month's
 * fare. If the seat changed during the month, only the latest one is billed.
 */
export async function transportFares(db: Db, organizationId: string, studentIds: string[], period: string): Promise<Map<string, TransportFare>> {
  const out = new Map<string, TransportFare>();
  const settings = await db.transportSettings.findUnique({ where: { organizationId }, select: { feeHead: { select: { id: true, name: true } } } });
  if (!settings?.feeHead) return out;
  const { id: feeHeadId, name } = settings.feeHead;
  const { startDate, endDate } = monthRange(period);
  const seats = await db.transportAllocation.findMany({
    where: { studentId: { in: studentIds }, startDate: { lte: toDateOnly(endDate) }, OR: [{ endDate: null }, { endDate: { gte: toDateOnly(startDate) } }] },
    select: { studentId: true, fare: true, stop: { select: { name: true } } },
    orderBy: { startDate: 'asc' },
  });
  for (const s of seats) out.set(s.studentId, { feeHeadId, description: `${name}: ${s.stop.name}`.slice(0, 120), amount: Number(s.fare) });
  return out;
}

const ALLOCATION_SELECT = {
  id: true,
  campusId: true,
  direction: true,
  fare: true,
  startDate: true,
  endDate: true,
  student: { select: STUDENT_BRIEF },
  stop: { select: { id: true, name: true, pickupTime: true, dropTime: true, route: { select: { id: true, name: true } } } },
} as const satisfies Prisma.TransportAllocationSelect;

const uniqueClash = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** Vehicles, routes with stops, and the seats students hold on them. */
@Injectable()
export class TransportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly locations: VehicleLocationsService,
  ) {}

  // ── Billing ────────────────────────────────────────────────────────────────

  async settings(scope: DataScope) {
    const [s, feeHeads] = await Promise.all([
      this.prisma.transportSettings.findUnique({ where: { organizationId: scope.organizationId } }),
      this.prisma.feeHead.findMany({ where: { organizationId: scope.organizationId, isActive: true, defaultFrequency: 'MONTHLY' }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    ]);
    return { feeHeadId: s?.feeHeadId ?? null, feeHeads };
  }

  async saveSettings(scope: DataScope, input: TransportSettingsInput) {
    const before = await this.settings(scope);
    const head = before.feeHeads.find((h) => h.id === input.feeHeadId);
    if (input.feeHeadId && !head) throw new BadRequestException('Choose an active monthly fee head.');
    await this.prisma.$transaction(async (tx) => {
      await tx.transportSettings.upsert({ where: { organizationId: scope.organizationId }, create: { organizationId: scope.organizationId, ...input }, update: input });
      await this.audit.record({ action: 'UPDATE', module: 'transport', entityType: 'TransportSettings', entityId: scope.organizationId, summary: head ? `Transport fares are billed under ${head.name}` : 'Stopped billing transport fares', before: { feeHeadId: before.feeHeadId }, after: input }, tx);
    });
    return this.settings(scope);
  }

  // ── Vehicles ───────────────────────────────────────────────────────────────

  async vehicles(scope: DataScope, q: TransportListQuery) {
    const where: Prisma.TransportVehicleWhereInput = { organizationId: scope.organizationId, campusId: { in: campusesIn(scope, q.campusId) }, ...searchWhere(q.search, ['registrationNumber', 'description', 'driverName']) };
    const [items, total] = await Promise.all([
      this.prisma.transportVehicle.findMany({
        where,
        include: { campus: { select: { id: true, name: true } }, routes: { select: { id: true, name: true } } },
        orderBy: orderByFor(q, ['registrationNumber', 'capacity'], [{ registrationNumber: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.transportVehicle.count({ where }),
    ]);
    const last = await this.locations.lastLocations(items.map((v) => v.id));
    return paginated(present(items.map((v) => ({ ...v, lastLocation: last.get(v.id) ?? null }))), total, q);
  }

  async createVehicle(scope: DataScope, input: VehicleInput) {
    assertCampus(scope, input.campusId);
    return this.saveVehicle((tx) => tx.transportVehicle.create({ data: { organizationId: scope.organizationId, ...input, ...vehicleDates(input) } }), 'CREATE', null);
  }

  async updateVehicle(scope: DataScope, id: string, input: UpdateVehicleInput) {
    const before = await this.findVehicle(scope, id);
    return this.saveVehicle(
      async (tx) => {
        const routes = await tx.transportRoute.findMany({ where: { vehicleId: id }, select: { id: true, name: true }, orderBy: { id: 'asc' } });
        for (const r of routes) await this.assertSeats(tx, r.id, input.capacity);
        if (!input.isActive && routes.length) throw new ConflictException(`This vehicle is used on ${routes.map((r) => r.name).join(', ')}. Change the route first.`);
        return tx.transportVehicle.update({ where: { id }, data: { ...input, ...vehicleDates(input) } });
      },
      'UPDATE',
      before,
    );
  }

  private async saveVehicle(write: (tx: Db) => Promise<{ id: string; campusId: string; registrationNumber: string }>, action: 'CREATE' | 'UPDATE', before: unknown) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const v = await write(tx);
        await this.audit.record({ action, module: 'transport', entityType: 'TransportVehicle', entityId: v.id, campusId: v.campusId, summary: `${action === 'CREATE' ? 'Added' : 'Updated'} vehicle ${v.registrationNumber}`, before, after: v }, tx);
        return present(v);
      });
    } catch (e) {
      if (uniqueClash(e)) throw new ConflictException('A vehicle with this registration number already exists.');
      throw e;
    }
  }

  async removeVehicle(scope: DataScope, id: string) {
    const v = await this.findVehicle(scope, id);
    if (await this.prisma.transportRoute.count({ where: { vehicleId: id } })) throw new ConflictException('This vehicle is used on a route. Change the route first.');
    await this.prisma.$transaction(async (tx) => {
      await tx.transportVehicle.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'transport', entityType: 'TransportVehicle', entityId: id, campusId: v.campusId, summary: `Deleted vehicle ${v.registrationNumber}`, before: v }, tx);
    });
  }

  // ── Routes ─────────────────────────────────────────────────────────────────

  async routes(scope: DataScope, q: TransportListQuery) {
    const today = await orgToday(this.prisma, scope.organizationId);
    const where: Prisma.TransportRouteWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: campusesIn(scope, q.campusId) },
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { stops: { some: { name: { contains: q.search, mode: 'insensitive' } } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.transportRoute.findMany({
        where,
        include: {
          campus: { select: { id: true, name: true } },
          vehicle: { select: { id: true, registrationNumber: true, capacity: true, driverName: true, driverPhone: true } },
          stops: { orderBy: { position: 'asc' }, include: { _count: { select: { allocations: { where: openOn(today) } } } } },
        },
        orderBy: orderByFor(q, ['name'], [{ name: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.transportRoute.count({ where }),
    ]);
    const last = await this.locations.lastLocations(rows.flatMap((r) => (r.vehicle ? [r.vehicle.id] : [])));
    const items = rows.map(({ stops, ...r }) => ({ ...r, vehicle: r.vehicle && { ...r.vehicle, lastLocation: last.get(r.vehicle.id) ?? null }, seatsTaken: stops.reduce((n, s) => n + s._count.allocations, 0), stops: stops.map(({ _count, ...s }) => ({ ...s, students: _count.allocations })) }));
    return paginated(present(items), total, q);
  }

  async createRoute(scope: DataScope, input: RouteInput) {
    assertCampus(scope, input.campusId);
    const { stops, ...route } = input;
    await this.assertVehicle(scope, input.campusId, input.vehicleId);
    return this.saveRoute(async (tx) => {
      const r = await tx.transportRoute.create({ data: { organizationId: scope.organizationId, ...route } });
      await tx.transportStop.createMany({ data: stops.map(({ id: _id, ...s }, i) => ({ ...s, routeId: r.id, position: i + 1 })) });
      return r;
    }, 'CREATE');
  }

  /** Saves the route with its full list of stops: listed ones are kept or added, missing ones removed if never used. */
  async updateRoute(scope: DataScope, id: string, input: UpdateRouteInput) {
    const before = await this.findRoute(scope, id);
    const { stops, ...route } = input;
    if (input.vehicleId !== before.vehicleId) await this.assertVehicle(scope, before.campusId, input.vehicleId);
    return this.saveRoute(async (tx) => {
      await this.lockRoute(tx, id);
      if (input.vehicleId) await this.assertSeats(tx, id, (await tx.transportVehicle.findUniqueOrThrow({ where: { id: input.vehicleId } })).capacity);
      if (!input.isActive && (await this.seatsTaken(tx, id))) throw new ConflictException('Students still use this route. End or move their seats first.');
      const existing = await tx.transportStop.findMany({ where: { routeId: id }, include: { _count: { select: { allocations: true } } } });
      const keep = new Set(stops.map((s) => s.id).filter(Boolean));
      if ([...keep].some((k) => !existing.some((e) => e.id === k))) throw new BadRequestException('One of the stops belongs to another route.');
      const gone = existing.filter((e) => !keep.has(e.id));
      const used = gone.find((g) => g._count.allocations > 0);
      if (used) throw new ConflictException(`Students have used the stop ${used.name}, so it can't be removed.`);
      await tx.transportStop.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } });
      for (const [i, { id: stopId, ...s }] of stops.entries()) {
        if (stopId) await tx.transportStop.update({ where: { id: stopId }, data: { ...s, position: i + 1 } });
        else await tx.transportStop.create({ data: { ...s, routeId: id, position: i + 1 } });
      }
      return tx.transportRoute.update({ where: { id }, data: route });
    }, 'UPDATE');
  }

  private async saveRoute(write: (tx: Db) => Promise<{ id: string; campusId: string; name: string }>, action: 'CREATE' | 'UPDATE') {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const r = await write(tx);
        await this.audit.record({ action, module: 'transport', entityType: 'TransportRoute', entityId: r.id, campusId: r.campusId, summary: `${action === 'CREATE' ? 'Added' : 'Updated'} route ${r.name}` }, tx);
        return present(await tx.transportRoute.findUniqueOrThrow({ where: { id: r.id }, include: { stops: { orderBy: { position: 'asc' } } } }));
      });
    } catch (e) {
      if (uniqueClash(e)) throw new ConflictException('This campus already has a route with this name.');
      throw e;
    }
  }

  async removeRoute(scope: DataScope, id: string) {
    const r = await this.findRoute(scope, id);
    if (await this.prisma.transportAllocation.count({ where: { stop: { routeId: id } } })) throw new ConflictException('Students have used this route, so its history must stay. Mark it inactive instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.transportStop.deleteMany({ where: { routeId: id } });
      await tx.transportRoute.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'transport', entityType: 'TransportRoute', entityId: id, campusId: r.campusId, summary: `Deleted route ${r.name}`, before: r }, tx);
    });
  }

  /** The driver's list: today's students by stop, with the contact who may be called. */
  async roster(scope: DataScope, id: string): Promise<{ filename: string; csv: string }> {
    const r = await this.findRoute(scope, id);
    const today = await orgToday(this.prisma, scope.organizationId);
    const rows = await this.prisma.transportAllocation.findMany({
      where: { stop: { routeId: id }, ...openOn(today) },
      select: { direction: true, stop: { select: { name: true, position: true, pickupTime: true, dropTime: true } }, student: { select: { ...STUDENT_BRIEF, guardians: { select: { guardian: { select: { firstName: true, lastName: true, phone: true } } }, orderBy: { isPrimary: 'desc' }, take: 1 } } } },
      orderBy: [{ stop: { position: 'asc' } }, { student: { firstName: 'asc' } }],
    });
    const lines = [
      ['Stop', 'Pick-up', 'Drop', 'Student', 'Admission no.', 'Travels', 'Guardian', 'Phone'],
      ...rows.map((a) => {
        const g = a.student.guardians[0]?.guardian;
        return [a.stop.name, a.stop.pickupTime, a.stop.dropTime, employeeName(a.student), a.student.admissionNumber, TRANSPORT_DIRECTION_LABELS[a.direction], g ? employeeName(g) : null, g?.phone ?? null];
      }),
    ];
    await this.audit.record({ action: 'EXPORT', module: 'transport', entityType: 'TransportRoute', entityId: id, campusId: r.campusId, summary: `Exported the student list of route ${r.name} (${rows.length} students)` });
    return { filename: `route-${r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'list'}.csv`, csv: `\uFEFF${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n` };
  }

  // ── Seats ──────────────────────────────────────────────────────────────────

  async allocations(scope: DataScope, q: AllocationListQuery) {
    const today = await orgToday(this.prisma, scope.organizationId);
    const where: Prisma.TransportAllocationWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: campusesIn(scope, q.campusId) } },
        q.routeId ? { stop: { routeId: q.routeId } } : {},
        q.studentId ? { studentId: q.studentId } : {},
        q.current ? { OR: [{ endDate: null }, { endDate: { gte: toDateOnly(today) } }] } : {},
        q.search
          ? {
              OR: [
                { student: { firstName: { contains: q.search, mode: 'insensitive' } } },
                { student: { lastName: { contains: q.search, mode: 'insensitive' } } },
                { student: { admissionNumber: { contains: q.search, mode: 'insensitive' } } },
                { stop: { name: { contains: q.search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.transportAllocation.findMany({ where, select: ALLOCATION_SELECT, orderBy: orderByFor(q, ['startDate', 'fare'], [{ startDate: 'desc' }, { id: 'desc' }]), ...pageArgs(q) }),
      this.prisma.transportAllocation.count({ where }),
    ]);
    return paginated(present(items), total, q);
  }

  /** Gives a student a seat. A seat they already hold ends the day before the new one starts. */
  async allocate(scope: DataScope, userId: string, input: AllocationInput) {
    const stop = await this.prisma.transportStop.findFirst({
      where: { id: input.stopId, route: { organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } } },
      include: { route: { include: { vehicle: { select: { capacity: true } } } } },
    });
    if (!stop) throw new NotFoundException('Stop not found.');
    const { route } = stop;
    if (!route.isActive) throw new ConflictException('This route is inactive.');
    const student = await this.prisma.student.findFirst({ where: { id: input.studentId, organizationId: scope.organizationId, campusId: route.campusId }, select: { ...STUDENT_BRIEF, status: true } });
    if (!student) throw new NotFoundException('Student not found at this campus.');
    if (student.status !== 'ACTIVE') throw new BadRequestException('Only active students can get a seat.');
    const start = toDateOnly(input.startDate);
    return this.prisma.$transaction(async (tx) => {
      await this.lockRoute(tx, route.id);
      await tx.$queryRaw`SELECT "id" FROM "students" WHERE "id" = ${student.id}::uuid FOR UPDATE`;
      const later = await tx.transportAllocation.findFirst({ where: { studentId: student.id, startDate: { gte: start } }, orderBy: { startDate: 'asc' } });
      if (later) throw new ConflictException(`This student already has a seat starting on ${fromDateOnly(later.startDate)}. End it first.`);
      await tx.transportAllocation.updateMany({ where: { studentId: student.id, startDate: { lt: start }, OR: [{ endDate: null }, { endDate: { gte: start } }] }, data: { endDate: toDateOnly(addDays(input.startDate, -1)) } });
      if (route.vehicle) {
        const taken = await tx.transportAllocation.count({ where: { stop: { routeId: route.id }, OR: [{ endDate: null }, { endDate: { gte: start } }] } });
        if (taken >= route.vehicle.capacity) throw new ConflictException(`This route is full (${taken} of ${route.vehicle.capacity} seats).`);
      }
      const a = await tx.transportAllocation.create({
        data: { organizationId: scope.organizationId, campusId: route.campusId, studentId: student.id, stopId: stop.id, direction: input.direction, fare: input.fare ?? stop.fare, startDate: start, createdById: userId },
        select: ALLOCATION_SELECT,
      });
      await this.audit.record({ action: 'CREATE', module: 'transport', entityType: 'TransportAllocation', entityId: a.id, campusId: route.campusId, summary: `Gave ${employeeName(student)} a seat on ${route.name} from ${stop.name}, starting ${input.startDate}` }, tx);
      return present(a);
    });
  }

  /** Ends a seat. One that hasn't started by then is removed, since the student never used it. */
  async end(scope: DataScope, id: string, input: EndAllocationInput) {
    const a = await this.prisma.transportAllocation.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, select: ALLOCATION_SELECT });
    if (!a) throw new NotFoundException('Seat not found.');
    const today = await orgToday(this.prisma, scope.organizationId);
    if (a.endDate && fromDateOnly(a.endDate) < today) throw new ConflictException('This seat has already ended.');
    const start = fromDateOnly(a.startDate);
    const unused = input.endDate < start && start > today;
    if (input.endDate < start && !unused) throw new BadRequestException('The last day cannot be before the first.');
    await this.prisma.$transaction(async (tx) => {
      if (unused) await tx.transportAllocation.delete({ where: { id } });
      else await tx.transportAllocation.update({ where: { id }, data: { endDate: toDateOnly(input.endDate) } });
      await this.audit.record({ action: unused ? 'DELETE' : 'UPDATE', module: 'transport', entityType: 'TransportAllocation', entityId: id, campusId: a.campusId, summary: `${unused ? 'Cancelled' : 'Ended'} the seat of ${employeeName(a.student)} on ${a.stop.route.name}${unused ? '' : `, last day ${input.endDate}`}` }, tx);
    });
  }

  private lockRoute(tx: Db, id: string) {
    return tx.$queryRaw`SELECT "id" FROM "transport_routes" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }
  /** Seats held now or from a later date. */
  private async seatsTaken(tx: Db, routeId: string): Promise<number> {
    const today = toDateOnly(new Date().toISOString().slice(0, 10));
    return tx.transportAllocation.count({ where: { stop: { routeId }, OR: [{ endDate: null }, { endDate: { gte: today } }] } });
  }
  private async assertSeats(tx: Db, routeId: string, capacity: number) {
    await this.lockRoute(tx, routeId);
    const taken = await this.seatsTaken(tx, routeId);
    if (taken > capacity) throw new ConflictException(`${taken} students have seats on this route, more than the vehicle's ${capacity}.`);
  }
  private async assertVehicle(scope: DataScope, campusId: string, vehicleId: string | null | undefined) {
    if (!vehicleId) return;
    if (!(await this.prisma.transportVehicle.count({ where: { id: vehicleId, organizationId: scope.organizationId, campusId, isActive: true } }))) throw new BadRequestException('Choose an active vehicle of this campus.');
  }
  private async findVehicle(scope: DataScope, id: string) {
    const v = await this.prisma.transportVehicle.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } } });
    if (!v) throw new NotFoundException('Vehicle not found.');
    return v;
  }
  private async findRoute(scope: DataScope, id: string) {
    const r = await this.prisma.transportRoute.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } } });
    if (!r) throw new NotFoundException('Route not found.');
    return r;
  }
}

const openOn = (date: string) => ({ startDate: { lte: toDateOnly(date) }, OR: [{ endDate: null }, { endDate: { gte: toDateOnly(date) } }] });
const vehicleDates = (v: { insuranceExpiry?: string | null; fitnessExpiry?: string | null }) => ({
  insuranceExpiry: v.insuranceExpiry ? toDateOnly(v.insuranceExpiry) : null,
  fitnessExpiry: v.fitnessExpiry ? toDateOnly(v.fitnessExpiry) : null,
});
