import { Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createOrganizationSchema,
  listQuerySchema,
  setOrganizationStatusSchema,
  updateOrganizationSchema,
  updateSchoolSettingsSchema,
  type CreateOrganizationInput,
  type ListQuery,
  type SetOrganizationStatusInput,
  type UpdateOrganizationInput,
  type UpdateSchoolSettingsInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { RequirePermission, Scope } from '../access/access.decorators.js';
import { OrganizationsService } from './organizations.service.js';

@ApiTags('Platform')
@Controller('platform/organizations')
export class PlatformOrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @RequirePermission('platform:view', 'platform')
  list(@ZodQuery(listQuerySchema) q: ListQuery) {
    return this.organizations.list(q);
  }

  @Post()
  @RequirePermission('platform:create', 'platform')
  create(@ZodBody(createOrganizationSchema) body: CreateOrganizationInput) {
    return this.organizations.create(body);
  }

  @Patch(':id/status')
  @RequirePermission('platform:manage', 'platform')
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(setOrganizationStatusSchema) body: SetOrganizationStatusInput,
  ) {
    return this.organizations.setStatus(id, body.status);
  }
}

@ApiTags('Organization')
@Controller('organization')
export class OrganizationController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @RequirePermission('organization:view')
  get(@Scope() scope: DataScope) {
    return this.organizations.get(scope.organizationId);
  }

  @Patch()
  @RequirePermission('organization:edit', 'organization')
  update(
    @Scope() scope: DataScope,
    @ZodBody(updateOrganizationSchema) body: UpdateOrganizationInput,
  ) {
    return this.organizations.update(scope.organizationId, body);
  }

  @Get('settings')
  @RequirePermission('master_data:view')
  settings(@Scope() scope: DataScope) {
    return this.organizations.getSettings(scope.organizationId);
  }

  @Patch('settings')
  @RequirePermission('organization:configure', 'organization')
  updateSettings(
    @Scope() scope: DataScope,
    @ZodBody(updateSchoolSettingsSchema) body: UpdateSchoolSettingsInput,
  ) {
    return this.organizations.updateSettings(scope.organizationId, body);
  }
}
