import { Controller, Get, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CAMPUS_HEADER, type PermissionKey } from '@school/shared';
import type { Request } from 'express';
import { fromDateOnly, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, AuthenticatedOnly, CurrentUser, type AuthenticatedUser } from '../access/access.decorators.js';
import { DashboardTodayService } from './dashboard-today.service.js';

/**
 * Role-aware overview. Each widget is computed only if the user holds the underlying
 * permission, and always within the campus scope of that permission. No static numbers.
 */
@ApiTags('Dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly todayWidgets: DashboardTodayService,
  ) {}

  /** Today's figures for the widgets the user may see: attendance, admissions, staff, leave, payroll, exams. */
  @AuthenticatedOnly()
  @Get('today')
  today(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    const header = req.headers[CAMPUS_HEADER];
    return this.todayWidgets.today(access, user, Array.isArray(header) ? header[0] : header);
  }

  @AuthenticatedOnly()
  @Get('overview')
  async overview(@Access() access: AccessContext, @Req() req: Request) {
    const header = req.headers[CAMPUS_HEADER];
    const requested = Array.isArray(header) ? header[0] : header;
    const scopeFor = (p: PermissionKey) => access.resolveScope(p, requested);
    const today = toDateOnly(new Date().toISOString().slice(0, 10));

    const campusScope = scopeFor('campuses:view');
    const masterScope = scopeFor('master_data:view');
    const userScope = scopeFor('users:view');
    const auditScope = scopeFor('audit_logs:view');

    const [campuses, structure, users, academic, holidays, activity] = await Promise.all([
      campusScope
        ? this.prisma.campus.findMany({
            where: {
              organizationId: campusScope.organizationId,
              id: { in: [...campusScope.campusIds] },
            },
            select: {
              id: true,
              name: true,
              code: true,
              status: true,
              capacity: true,
              _count: { select: { classes: true, sections: true, rooms: true } },
            },
            orderBy: { name: 'asc' },
          })
        : null,
      masterScope
        ? Promise.all([
            this.prisma.schoolClass.count({
              where: { campusId: { in: [...masterScope.campusIds] }, isActive: true },
            }),
            this.prisma.section.count({
              where: { campusId: { in: [...masterScope.campusIds] }, isActive: true },
            }),
            this.prisma.section.aggregate({
              where: { campusId: { in: [...masterScope.campusIds] }, isActive: true },
              _sum: { capacity: true },
            }),
            this.prisma.subject.count({
              where: { organizationId: masterScope.organizationId, isActive: true },
            }),
            this.prisma.room.count({
              where: { campusId: { in: [...masterScope.campusIds] }, isActive: true },
            }),
          ]).then(([classes, sections, seats, subjects, rooms]) => ({
            classes,
            sections,
            seatCapacity: seats._sum.capacity ?? 0,
            subjects,
            rooms,
          }))
        : null,
      userScope
        ? this.prisma.user
            .groupBy({
              by: ['status'],
              where: {
                organizationId: userScope.organizationId,
                deletedAt: null,
                ...(userScope.organizationWide && !requested
                  ? {}
                  : {
                      roles: {
                        some: { revokedAt: null, campusId: { in: [...userScope.campusIds] } },
                      },
                    }),
              },
              _count: { _all: true },
            })
            .then((rows) => Object.fromEntries(rows.map((r) => [r.status, r._count._all])))
        : null,
      masterScope
        ? this.prisma.academicYear.findFirst({
            where: { organizationId: masterScope.organizationId, isCurrent: true },
            select: {
              id: true,
              name: true,
              startDate: true,
              endDate: true,
              sessions: {
                where: { startDate: { lte: today }, endDate: { gte: today } },
                select: { name: true, startDate: true, endDate: true },
                take: 1,
              },
            },
          })
        : null,
      masterScope
        ? this.prisma.holiday.findMany({
            where: {
              organizationId: masterScope.organizationId,
              isActive: true,
              endDate: { gte: today },
              OR: [{ campusId: null }, { campusId: { in: [...masterScope.campusIds] } }],
            },
            select: {
              id: true,
              name: true,
              type: true,
              startDate: true,
              endDate: true,
              campus: { select: { name: true } },
            },
            orderBy: { startDate: 'asc' },
            take: 5,
          })
        : null,
      auditScope
        ? this.prisma.auditLog.findMany({
            where:
              auditScope.organizationWide && !requested
                ? { organizationId: auditScope.organizationId }
                : {
                    organizationId: auditScope.organizationId,
                    campusId: { in: [...auditScope.campusIds] },
                  },
            select: {
              id: true,
              action: true,
              entityType: true,
              summary: true,
              actorName: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 8,
          })
        : null,
    ]);

    return {
      campuses,
      structure,
      users,
      academicYear: academic
        ? {
            id: academic.id,
            name: academic.name,
            startDate: fromDateOnly(academic.startDate),
            endDate: fromDateOnly(academic.endDate),
            currentTerm: academic.sessions[0]
              ? {
                  name: academic.sessions[0].name,
                  startDate: fromDateOnly(academic.sessions[0].startDate),
                  endDate: fromDateOnly(academic.sessions[0].endDate),
                }
              : null,
          }
        : null,
      upcomingHolidays:
        holidays?.map((h) => ({
          ...h,
          startDate: fromDateOnly(h.startDate),
          endDate: fromDateOnly(h.endDate),
        })) ?? null,
      recentActivity: activity,
    };
  }
}
