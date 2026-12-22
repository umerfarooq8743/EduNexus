import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  reportListQuerySchema,
  runReportSchema,
  saveReportSchema,
  updateReportSchema,
  type ReportListQuery,
  type RunReportInput,
  type SaveReportInput,
  type UpdateReportInput,
} from '@school/validation';
import type { Response } from 'express';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, RequirePermission } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { ReportsService } from './reports.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('datasets')
  @RequirePermission('reports:view')
  datasets(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext) {
    return this.reports.datasets(viewer, access);
  }

  /** Also needs the dataset's own permission (checked in the service). */
  @Post('run')
  @HttpCode(200)
  @RequirePermission('reports:view')
  run(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(runReportSchema) body: RunReportInput) {
    return this.reports.run(viewer, access, body);
  }

  @Post('export')
  @HttpCode(200)
  @RequirePermission('reports:export')
  async export(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(runReportSchema) body: RunReportInput, @Res({ passthrough: true }) res: Response) {
    const { filename, csv } = await this.reports.exportCsv(viewer, access, body);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    return csv;
  }

  @Get()
  @RequirePermission('reports:view')
  list(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodQuery(reportListQuerySchema) q: ReportListQuery) {
    return this.reports.list(viewer, access, q);
  }

  @Get(':id')
  @RequirePermission('reports:view')
  get(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    return this.reports.get(viewer, access, id);
  }

  @Post()
  @RequirePermission('reports:create')
  create(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(saveReportSchema) body: SaveReportInput) {
    return this.reports.create(viewer, access, body);
  }

  @Patch(':id')
  @RequirePermission('reports:edit')
  update(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('id', uuid) id: string, @ZodBody(updateReportSchema) body: UpdateReportInput) {
    return this.reports.update(viewer, access, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('reports:delete')
  async remove(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    await this.reports.remove(viewer, access, id);
  }
}
