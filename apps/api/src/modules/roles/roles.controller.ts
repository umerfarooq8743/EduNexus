import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PERMISSION_ACTION_LABELS, PERMISSION_GROUPS, PERMISSION_MODULES } from '@school/shared';
import {
  cloneRoleSchema,
  createRoleSchema,
  listQuerySchema,
  updateRoleSchema,
  type CloneRoleInput,
  type CreateRoleInput,
  type ListQuery,
  type UpdateRoleInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, RequirePermission, Scope } from '../access/access.decorators.js';
import { RolesService } from './roles.service.js';

@ApiTags('Roles & permissions')
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('permission-catalog')
  @RequirePermission('roles:view')
  catalog() {
    return {
      groups: PERMISSION_GROUPS,
      actions: PERMISSION_ACTION_LABELS,
      modules: PERMISSION_MODULES.filter((m) => !('platform' in m && m.platform)),
    };
  }

  @Get()
  @RequirePermission('roles:view')
  list(@Scope() scope: DataScope, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.roles.list(scope, q);
  }

  @Get(':id')
  @RequirePermission('roles:view')
  get(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.roles.get(scope, id);
  }

  @Get(':id/assignments')
  @RequirePermission('roles:view')
  assignments(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.roles.assignments(scope, id);
  }

  @Post()
  @RequirePermission('roles:create', 'organization')
  create(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @ZodBody(createRoleSchema) body: CreateRoleInput,
  ) {
    return this.roles.create(scope, access, body);
  }

  @Post(':id/clone')
  @RequirePermission('roles:create', 'organization')
  clone(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(cloneRoleSchema) body: CloneRoleInput,
  ) {
    return this.roles.clone(scope, access, id, body);
  }

  @Patch(':id')
  @RequirePermission('roles:edit', 'organization')
  update(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateRoleSchema) body: UpdateRoleInput,
  ) {
    return this.roles.update(scope, access, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('roles:delete', 'organization')
  async remove(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    await this.roles.remove(scope, id);
  }
}
