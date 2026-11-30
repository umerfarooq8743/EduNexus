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
import {
  createCampusSchema,
  listQuerySchema,
  updateCampusSchema,
  type CreateCampusInput,
  type ListQuery,
  type UpdateCampusInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { RequirePermission, Scope } from '../access/access.decorators.js';
import { CampusesService } from './campuses.service.js';

@ApiTags('Campuses')
@Controller('campuses')
export class CampusesController {
  constructor(private readonly campuses: CampusesService) {}

  @Get()
  @RequirePermission('campuses:view')
  list(@Scope() scope: DataScope, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.campuses.list(scope, q);
  }

  @Get(':id')
  @RequirePermission('campuses:view')
  get(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.campuses.get(scope, id);
  }

  @Post()
  @RequirePermission('campuses:create', 'organization')
  create(@Scope() scope: DataScope, @ZodBody(createCampusSchema) body: CreateCampusInput) {
    return this.campuses.create(scope, body);
  }

  @Patch(':id')
  @RequirePermission('campuses:edit')
  update(
    @Scope() scope: DataScope,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateCampusSchema) body: UpdateCampusInput,
  ) {
    return this.campuses.update(scope, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('campuses:delete', 'organization')
  async remove(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    await this.campuses.remove(scope, id);
  }
}
