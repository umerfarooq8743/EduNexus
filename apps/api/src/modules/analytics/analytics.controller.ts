import { Controller, Get, HttpCode, Post, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  analyticsExportSchema,
  analyticsFilterSchema,
  analyticsHistoryQuerySchema,
  analyticsSnapshotSchema,
  atRiskQuerySchema,
  campusComparisonQuerySchema,
  type AnalyticsExportInput,
  type AnalyticsFilterInput,
  type AnalyticsHistoryQuery,
  type AnalyticsSnapshotInput,
  type AtRiskQuery,
  type CampusComparisonQuery,
} from '@school/validation';
import type { Response } from 'express';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, RequirePermission } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { AiSummaryService } from './ai-summary.js';
import { AnalyticsExportService } from './analytics-export.service.js';
import { AnalyticsHistoryService } from './analytics-history.service.js';
import { AnalyticsService } from './analytics.service.js';
import { CampusComparisonService } from './campus-comparison.service.js';

@ApiTags('Analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly ai: AiSummaryService,
    private readonly campuses: CampusComparisonService,
    private readonly historyService: AnalyticsHistoryService,
    private readonly exports: AnalyticsExportService,
  ) {}

  /** Students ranked by the rules-based risk score, with the factors behind each score. */
  @Get('at-risk')
  @RequirePermission('analytics:view')
  atRisk(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodQuery(atRiskQuerySchema) q: AtRiskQuery) {
    return this.analytics.atRisk(viewer, access, q);
  }

  /** Risk distribution, section comparison and subject difficulty. */
  @Get('overview')
  @RequirePermission('analytics:view')
  async overview(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodQuery(analyticsFilterSchema) q: AnalyticsFilterInput) {
    return { ...(await this.analytics.overview(viewer, access, q)), aiSummaryAvailable: this.ai.enabled };
  }

  /** Optional written summary of the same aggregate figures (no names or ids leave the system). */
  @Post('summary')
  @HttpCode(200)
  @RequirePermission('analytics:view')
  async summary(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(analyticsFilterSchema) body: AnalyticsFilterInput) {
    return this.ai.summarize(await this.analytics.overview(viewer, access, body));
  }

  /** Campus-by-campus figures from live records; each column needs that module's permission at the campus. */
  @Get('campuses')
  @RequirePermission('analytics:view')
  compareCampuses(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodQuery(campusComparisonQuerySchema) q: CampusComparisonQuery) {
    return this.campuses.compare(viewer, access, q);
  }

  /** Stored daily figures of a section, or of a campus's totals (campus-wide access only). */
  @Get('history')
  @RequirePermission('analytics:view')
  history(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodQuery(analyticsHistoryQuerySchema) q: AnalyticsHistoryQuery) {
    return this.historyService.history(viewer, access, q);
  }

  /** Take today's snapshot now (replaces today's figures). */
  @Post('snapshots')
  @RequirePermission('analytics:configure')
  snapshot(@CurrentViewer() viewer: Viewer, @ZodBody(analyticsSnapshotSchema) body: AnalyticsSnapshotInput) {
    return this.historyService.takeNow(viewer, body);
  }

  /** One analytics view as CSV or Excel; audited. */
  @Post('export')
  @HttpCode(200)
  @RequirePermission('analytics:export')
  async export(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(analyticsExportSchema) body: AnalyticsExportInput, @Res({ passthrough: true }) res: Response) {
    const { filename, type, data } = await this.exports.export(viewer, access, body);
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    return new StreamableFile(data, { type, length: data.length });
  }
}
