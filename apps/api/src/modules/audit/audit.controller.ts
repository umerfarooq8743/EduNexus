import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { listQuerySchema } from '@school/validation';
import { z } from 'zod';
import { PrismaService } from '../../database/prisma.service.js';
import { pageArgs, paginated } from '../../common/pagination.js';
import { ZodQuery } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { RequirePermission, Scope } from '../access/access.decorators.js';

const auditQuerySchema = listQuerySchema.extend({
  entityType: z.string().max(60).optional(),
  entityId: z.string().max(60).optional(),
  actorUserId: z.uuid().optional(),
  action: z.string().max(40).optional(),
  module: z.string().max(50).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
type AuditQuery = z.infer<typeof auditQuerySchema>;

const AUDIT_SELECT = {
  id: true,
  campusId: true,
  actorUserId: true,
  actorName: true,
  action: true,
  module: true,
  entityType: true,
  entityId: true,
  summary: true,
  changes: true,
  ipAddress: true,
  createdAt: true,
} as const;

/**
 * Read-only access to the append-only audit trail. Org-wide holders see organization-level
 * events plus every campus; campus holders only see events tagged with their campuses.
 */
@ApiTags('Audit logs')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  private scopeWhere(scope: DataScope) {
    return scope.organizationWide
      ? { organizationId: scope.organizationId }
      : { organizationId: scope.organizationId, campusId: { in: [...scope.campusIds] } };
  }

  @Get()
  @RequirePermission('audit_logs:view')
  async list(@Scope() scope: DataScope, @ZodQuery(auditQuerySchema) q: AuditQuery) {
    const where = {
      ...this.scopeWhere(scope),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.actorUserId ? { actorUserId: q.actorUserId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.module ? { module: q.module } : {}),
      ...(q.search ? { summary: { contains: q.search, mode: 'insensitive' as const } } : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(`${q.from}T00:00:00.000Z`) } : {}),
              ...(q.to
                ? { lt: new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + 86_400_000) }
                : {}),
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        select: AUDIT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q),
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  /** Full detail (before/after snapshots) of one audit entry. */
  @Get(':id')
  @RequirePermission('audit_logs:view')
  async get(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.auditLog.findFirstOrThrow({
      where: { AND: [{ id }, this.scopeWhere(scope)] },
    });
  }

  /** Timeline of one entity (e.g. a campus or user). */
  @Get('timeline/:entityType/:entityId')
  @RequirePermission('audit_logs:view')
  timeline(
    @Scope() scope: DataScope,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
  ) {
    return this.prisma.auditLog.findMany({
      where: { ...this.scopeWhere(scope), entityType, entityId },
      select: AUDIT_SELECT,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }
}
