import { createParamDecorator, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from './access-context.js';

/** The resolved campus scope of the route permission plus the acting user. */
export interface Viewer {
  scope: DataScope;
  userId: string;
}

/** `@CurrentViewer()` — campus scope of the route's permission and the signed-in user id. */
export const CurrentViewer = createParamDecorator((_: unknown, ctx: ExecutionContext): Viewer => {
  const req = ctx.switchToHttp().getRequest<Request>();
  if (!req.scope || !req.user) {
    throw new Error('CurrentViewer used on a route without a campus/organization permission');
  }
  return { scope: req.scope, userId: req.user.id };
});

/**
 * Concrete record-level visibility, resolved once per request.
 *
 * - `fullCampusIds`: every record of these campuses is visible.
 * - `sectionIds`: in section-limited campuses (teachers), only these sections are visible.
 * - `ownUserId` + `ownCampusIds`: in own-records campuses (students), only the user's own record.
 */
export interface RecordScope {
  organizationId: string;
  campusIds: readonly string[];
  fullCampusIds: readonly string[];
  sectionIds: readonly string[];
  ownCampusIds: readonly string[];
  ownUserId: string;
}

const NONE = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class RecordScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve({ scope, userId }: Viewer): Promise<RecordScope> {
    const limits = scope.limits ?? {};
    const fullCampusIds = scope.campusIds.filter((id) => !limits[id]);
    const sectionCampusIds = scope.campusIds.filter((id) => limits[id] === 'ASSIGNED_SECTIONS');
    const ownCampusIds = scope.campusIds.filter((id) => limits[id] === 'OWN_RECORDS');

    let sectionIds: string[] = [];
    if (sectionCampusIds.length) {
      const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
      const rows = await this.prisma.teachingAssignment.findMany({
        where: {
          teacherId: userId,
          campusId: { in: sectionCampusIds },
          academicYear: {
            OR: [{ isCurrent: true }, { startDate: { lte: today }, endDate: { gte: today } }],
          },
        },
        select: { sectionId: true },
      });
      sectionIds = [...new Set(rows.map((r) => r.sectionId))];
    }
    return {
      organizationId: scope.organizationId,
      campusIds: scope.campusIds,
      fullCampusIds,
      sectionIds,
      ownCampusIds,
      ownUserId: userId,
    };
  }

  /** Is everything in scope visible (no record-level limits)? */
  static isUnrestricted(rs: RecordScope): boolean {
    return rs.fullCampusIds.length === rs.campusIds.length;
  }

  /** Students visible to the viewer (current placement decides section visibility). */
  static studentWhere(rs: RecordScope): Prisma.StudentWhereInput {
    const or: Prisma.StudentWhereInput[] = [];
    if (rs.fullCampusIds.length) or.push({ campusId: { in: [...rs.fullCampusIds] } });
    if (rs.sectionIds.length) {
      or.push({ enrollments: { some: { status: 'ACTIVE', sectionId: { in: [...rs.sectionIds] } } } });
    }
    if (rs.ownCampusIds.length) {
      or.push({ campusId: { in: [...rs.ownCampusIds] }, userId: rs.ownUserId });
    }
    return {
      organizationId: rs.organizationId,
      deletedAt: null,
      OR: or.length ? or : [{ id: NONE }],
    };
  }

  /** Sections visible to the viewer. */
  static sectionWhere(rs: RecordScope): Prisma.SectionWhereInput {
    const or: Prisma.SectionWhereInput[] = [];
    if (rs.fullCampusIds.length) or.push({ campusId: { in: [...rs.fullCampusIds] } });
    if (rs.sectionIds.length) or.push({ id: { in: [...rs.sectionIds] } });
    return { organizationId: rs.organizationId, OR: or.length ? or : [{ id: NONE }] };
  }

  /** Attendance rows visible to the viewer. */
  static attendanceWhere(rs: RecordScope): Prisma.StudentAttendanceWhereInput {
    const or: Prisma.StudentAttendanceWhereInput[] = [];
    if (rs.fullCampusIds.length) or.push({ campusId: { in: [...rs.fullCampusIds] } });
    if (rs.sectionIds.length) or.push({ sectionId: { in: [...rs.sectionIds] } });
    if (rs.ownCampusIds.length) {
      or.push({ campusId: { in: [...rs.ownCampusIds] }, student: { userId: rs.ownUserId } });
    }
    return { organizationId: rs.organizationId, OR: or.length ? or : [{ id: NONE }] };
  }

  /** Can the viewer act on a section (mark attendance, view its roster)? */
  static canAccessSection(rs: RecordScope, section: { id: string; campusId: string }): boolean {
    return rs.fullCampusIds.includes(section.campusId) || rs.sectionIds.includes(section.id);
  }
}

/** Campuses where the viewer has full (unrestricted) record access — required for writes to shared setup. */
export function fullCampusIds(scope: DataScope): string[] {
  return scope.campusIds.filter((id) => !scope.limits?.[id]);
}
