import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  coScholasticAreaListQuerySchema,
  coScholasticAreaSchema,
  reopenMarkSheetSchema,
  reviewMarkSheetSchema,
  saveCoScholasticSchema,
  type CoScholasticAreaInput,
  type CoScholasticAreaListQuery,
  type ReopenMarkSheetInput,
  type ReviewMarkSheetInput,
  type SaveCoScholasticInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, RequirePermission, Scope } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { CoScholasticService } from './co-scholastic.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Co-scholastic grades')
@Controller('co-scholastic')
export class CoScholasticController {
  constructor(private readonly coScholastic: CoScholasticService) {}

  @Get('areas')
  @RequirePermission('exams:view')
  areas(@Scope() scope: DataScope, @ZodQuery(coScholasticAreaListQuerySchema) q: CoScholasticAreaListQuery) {
    return this.coScholastic.listAreas(scope, q);
  }

  /** Areas belong to the organization, so changing them needs the permission organization-wide. */
  @Post('areas')
  @RequirePermission('exams:configure', 'organization')
  createArea(@Scope() scope: DataScope, @ZodBody(coScholasticAreaSchema) body: CoScholasticAreaInput) {
    return this.coScholastic.createArea(scope, body);
  }

  @Put('areas/:id')
  @RequirePermission('exams:configure', 'organization')
  updateArea(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(coScholasticAreaSchema) body: CoScholasticAreaInput) {
    return this.coScholastic.updateArea(scope, id, body);
  }

  @Delete('areas/:id')
  @HttpCode(204)
  @RequirePermission('exams:configure', 'organization')
  async removeArea(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.coScholastic.removeArea(scope, id);
  }

  @Get('term-results/:termResultId/sheets')
  @RequirePermission('marks:view')
  sheets(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('termResultId', uuid) termResultId: string) {
    return this.coScholastic.sheets(viewer, access, termResultId);
  }

  @Get('term-results/:termResultId/sections/:sectionId')
  @RequirePermission('marks:view')
  sheet(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('termResultId', uuid) termResultId: string, @Param('sectionId', uuid) sectionId: string) {
    return this.coScholastic.sheet(viewer, access, termResultId, sectionId);
  }

  @Put('term-results/:termResultId/sections/:sectionId')
  @RequirePermission('marks:create')
  save(@CurrentViewer() viewer: Viewer, @Param('termResultId', uuid) termResultId: string, @Param('sectionId', uuid) sectionId: string, @ZodBody(saveCoScholasticSchema) body: SaveCoScholasticInput) {
    return this.coScholastic.save(viewer, termResultId, sectionId, body);
  }

  @Post('term-results/:termResultId/sections/:sectionId/submit')
  @HttpCode(200)
  @RequirePermission('marks:create')
  submit(@CurrentViewer() viewer: Viewer, @Param('termResultId', uuid) termResultId: string, @Param('sectionId', uuid) sectionId: string) {
    return this.coScholastic.submit(viewer, termResultId, sectionId);
  }

  /** Approve or return; `marks:approve` is checked at the result's campus. */
  @Post('term-results/:termResultId/sections/:sectionId/review')
  @HttpCode(200)
  @RequirePermission('marks:view')
  review(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('termResultId', uuid) termResultId: string,
    @Param('sectionId', uuid) sectionId: string,
    @ZodBody(reviewMarkSheetSchema) body: ReviewMarkSheetInput,
  ) {
    return this.coScholastic.review(viewer, access, termResultId, sectionId, body);
  }

  @Post('term-results/:termResultId/sections/:sectionId/reopen')
  @HttpCode(200)
  @RequirePermission('marks:view')
  reopen(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('termResultId', uuid) termResultId: string,
    @Param('sectionId', uuid) sectionId: string,
    @ZodBody(reopenMarkSheetSchema) body: ReopenMarkSheetInput,
  ) {
    return this.coScholastic.reopen(viewer, access, termResultId, sectionId, body);
  }
}
