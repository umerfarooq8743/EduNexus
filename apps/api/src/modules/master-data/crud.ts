import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  type Type,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { toggleActiveSchema, type ToggleActiveInput, type ListQuery } from '@school/validation';
import type { z } from 'zod';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { RequirePermission, Scope } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';

/**
 * Minimal structural view of a Prisma model delegate. Prisma's generated delegate types are
 * not assignable to a common generic interface, so each definition adapts its delegate once
 * (a single, documented cast) and the CRUD engine stays fully typed against this interface.
 */
export interface Row {
  id: string;
  [key: string]: unknown;
}
export interface Delegate {
  findMany(args: object): Promise<Row[]>;
  count(args: object): Promise<number>;
  findFirst(args: object): Promise<Row | null>;
  create(args: object): Promise<Row>;
  update(args: object): Promise<Row>;
  delete(args: object): Promise<Row>;
}

export interface CrudContext {
  tx: Tx;
  scope: DataScope;
}

/** How records relate to campuses. */
export type CampusMode = 'none' | 'required' | 'optional';

export interface CrudDefinition<
  C extends z.ZodType = z.ZodType,
  U extends z.ZodType = z.ZodType,
  Q extends z.ZodType = z.ZodType,
> {
  /** URL segment under /master-data. */
  path: string;
  /** Audit entity type, e.g. "AcademicYear". */
  entityType: string;
  /** Human label, e.g. "Academic year". */
  label: string;
  delegate: (db: Tx) => Delegate;
  campusMode: CampusMode;
  createSchema: C;
  updateSchema: U;
  listSchema: Q;
  searchFields: readonly string[];
  sortFields: readonly string[];
  defaultSort: Record<string, 'asc' | 'desc'>[];
  include?: object;
  /** Extra list filters derived from the validated query. */
  listWhere?: (query: z.output<Q>) => object;
  /** Validate relations and build the create payload (without organizationId). */
  prepareCreate: (input: z.output<C>, ctx: CrudContext) => Promise<Record<string, unknown>>;
  /** Validate relations and build the update payload. */
  prepareUpdate: (
    input: z.output<U>,
    existing: Row,
    ctx: CrudContext,
  ) => Promise<Record<string, unknown>>;
  /** Hook after create/update inside the same transaction (e.g. nested children). */
  afterWrite?: (row: Row, input: z.output<C> | z.output<U>, ctx: CrudContext) => Promise<void>;
  /** Called before delete; throw to block. */
  beforeDelete?: (row: Row, ctx: CrudContext) => Promise<void>;
  present?: (row: Row) => unknown;
}

/** Best human-readable name of a record for audit summaries. */
export function displayName(row: Row): string {
  for (const key of ['name', 'label', 'code']) {
    const value = row[key];
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

export class CrudEngine {
  constructor(
    private readonly def: CrudDefinition,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private readScopeWhere(scope: DataScope): object {
    const base = { organizationId: scope.organizationId };
    switch (this.def.campusMode) {
      case 'none':
        return base;
      case 'required':
        return { ...base, campusId: { in: [...scope.campusIds] } };
      case 'optional':
        return { ...base, OR: [{ campusId: null }, { campusId: { in: [...scope.campusIds] } }] };
    }
  }

  /** Writes to org-level records (or organization-wide optional-campus records) need org-wide access. */
  private assertWritable(scope: DataScope, campusId: string | null | undefined): void {
    if (this.def.campusMode === 'none' || campusId === null || campusId === undefined) {
      if (!scope.organizationWide) {
        throw new ForbiddenException(
          `Only organization-level administrators can change this ${this.def.label.toLowerCase()}.`,
        );
      }
      return;
    }
    if (!scope.campusIds.includes(campusId)) {
      throw new ForbiddenException('You do not have access to this campus.');
    }
  }

  private present(row: Row): unknown {
    return this.def.present ? this.def.present(row) : row;
  }

  async list(scope: DataScope, query: ListQuery & Record<string, unknown>) {
    const where = {
      AND: [
        this.readScopeWhere(scope),
        searchWhere(query.search, this.def.searchFields),
        query.isActive === undefined ? {} : { isActive: query.isActive },
        this.def.listWhere ? this.def.listWhere(query) : {},
      ],
    };
    const delegate = this.def.delegate(this.prisma);
    const [rows, total] = await Promise.all([
      delegate.findMany({
        where,
        ...(this.def.include ? { include: this.def.include } : {}),
        orderBy: orderByFor(query, this.def.sortFields, this.def.defaultSort),
        ...pageArgs(query),
      }),
      delegate.count({ where }),
    ]);
    return paginated(
      rows.map((r) => this.present(r)),
      total,
      query,
    );
  }

  private async find(db: Tx, scope: DataScope, id: string): Promise<Row> {
    const row = await this.def.delegate(db).findFirst({
      where: { AND: [{ id }, this.readScopeWhere(scope)] },
      ...(this.def.include ? { include: this.def.include } : {}),
    });
    if (!row) throw new NotFoundException(`${this.def.label} not found.`);
    return row;
  }

  async get(scope: DataScope, id: string) {
    return this.present(await this.find(this.prisma, scope, id));
  }

  async create(scope: DataScope, input: unknown) {
    return this.prisma.$transaction(async (tx) => {
      const ctx = { tx, scope };
      const data = await this.def.prepareCreate(input, ctx);
      this.assertWritable(scope, data['campusId'] as string | null | undefined);
      const created = await this.def
        .delegate(tx)
        .create({ data: { ...data, organizationId: scope.organizationId } });
      await this.def.afterWrite?.(created, input, ctx);
      const row = await this.find(tx, scope, created.id);
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'master_data',
          entityType: this.def.entityType,
          entityId: row.id,
          campusId: (row['campusId'] as string | null | undefined) ?? null,
          summary: `Created ${this.def.label.toLowerCase()} ${displayName(row)}`.trim(),
          after: this.present(row),
        },
        tx,
      );
      return this.present(row);
    });
  }

  async update(scope: DataScope, id: string, input: unknown) {
    return this.prisma.$transaction(async (tx) => {
      const ctx = { tx, scope };
      const existing = await this.find(tx, scope, id);
      this.assertWritable(scope, existing['campusId'] as string | null | undefined);
      const data = await this.def.prepareUpdate(input, existing, ctx);
      if ('campusId' in data)
        this.assertWritable(scope, data['campusId'] as string | null | undefined);
      await this.def.delegate(tx).update({ where: { id }, data });
      await this.def.afterWrite?.(existing, input, ctx);
      const row = await this.find(tx, scope, id);
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'master_data',
          entityType: this.def.entityType,
          entityId: id,
          campusId: (row['campusId'] as string | null | undefined) ?? null,
          summary: `Updated ${this.def.label.toLowerCase()} ${displayName(row)}`.trim(),
          before: this.present(existing),
          after: this.present(row),
        },
        tx,
      );
      return this.present(row);
    });
  }

  async setActive(scope: DataScope, id: string, isActive: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.find(tx, scope, id);
      this.assertWritable(scope, existing['campusId'] as string | null | undefined);
      if (!isActive && existing['isCurrent'] === true) {
        throw new BadRequestException(
          `The current ${this.def.label.toLowerCase()} cannot be deactivated.`,
        );
      }
      if (!isActive && existing['isDefault'] === true) {
        throw new BadRequestException(
          `The default ${this.def.label.toLowerCase()} cannot be deactivated.`,
        );
      }
      await this.def.delegate(tx).update({ where: { id }, data: { isActive } });
      const row = await this.find(tx, scope, id);
      await this.audit.record(
        {
          action: isActive ? 'ACTIVATE' : 'DEACTIVATE',
          module: 'master_data',
          entityType: this.def.entityType,
          entityId: id,
          campusId: (row['campusId'] as string | null | undefined) ?? null,
          summary:
            `${isActive ? 'Activated' : 'Deactivated'} ${this.def.label.toLowerCase()} ${displayName(row)}`.trim(),
          before: { isActive: existing['isActive'] },
          after: { isActive },
        },
        tx,
      );
      return this.present(row);
    });
  }

  /** Deletes only unreferenced records; FK RESTRICT violations become a friendly 409. */
  async remove(scope: DataScope, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const existing = await this.find(tx, scope, id);
      this.assertWritable(scope, existing['campusId'] as string | null | undefined);
      if (existing['isSystem'] === true) {
        throw new BadRequestException(
          `Built-in ${this.def.label.toLowerCase()} values cannot be deleted. Deactivate it instead.`,
        );
      }
      await this.def.beforeDelete?.(existing, { tx, scope });
      await this.def.delegate(tx).delete({ where: { id } });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'master_data',
          entityType: this.def.entityType,
          entityId: id,
          campusId: (existing['campusId'] as string | null | undefined) ?? null,
          summary: `Deleted ${this.def.label.toLowerCase()} ${displayName(existing)}`.trim(),
          before: this.present(existing),
        },
        tx,
      );
    });
  }
}

/** Build a fully permission-guarded REST controller for a master data definition. */
export function createCrudController(def: CrudDefinition): Type<unknown> {
  const writeLevel = def.campusMode === 'none' ? 'organization' : 'campus';

  @ApiTags('Master data')
  @Controller(`master-data/${def.path}`)
  class CrudController {
    private readonly engine: CrudEngine;

    constructor(
      @Inject(PrismaService) prisma: PrismaService,
      @Inject(AuditService) audit: AuditService,
    ) {
      this.engine = new CrudEngine(def, prisma, audit);
    }

    @Get()
    @RequirePermission('master_data:view')
    list(
      @Scope() scope: DataScope,
      @ZodQuery(def.listSchema) query: ListQuery & Record<string, unknown>,
    ) {
      return this.engine.list(scope, query);
    }

    @Get(':id')
    @RequirePermission('master_data:view')
    get(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
      return this.engine.get(scope, id);
    }

    @Post()
    @RequirePermission('master_data:create', writeLevel)
    create(@Scope() scope: DataScope, @ZodBody(def.createSchema) body: unknown) {
      return this.engine.create(scope, body);
    }

    @Patch(':id')
    @RequirePermission('master_data:edit', writeLevel)
    update(
      @Scope() scope: DataScope,
      @Param('id', ParseUUIDPipe) id: string,
      @ZodBody(def.updateSchema) body: unknown,
    ) {
      return this.engine.update(scope, id, body);
    }

    @Patch(':id/status')
    @RequirePermission('master_data:edit', writeLevel)
    setActive(
      @Scope() scope: DataScope,
      @Param('id', ParseUUIDPipe) id: string,
      @ZodBody(toggleActiveSchema) body: ToggleActiveInput,
    ) {
      return this.engine.setActive(scope, id, body.isActive);
    }

    @Delete(':id')
    @HttpCode(204)
    @RequirePermission('master_data:delete', writeLevel)
    async remove(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
      await this.engine.remove(scope, id);
    }
  }

  const name = def.path.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase());
  Object.defineProperty(CrudController, 'name', { value: `${name}Controller` });
  return CrudController;
}
