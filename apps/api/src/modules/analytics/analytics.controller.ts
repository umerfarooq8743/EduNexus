import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  analyticsFilterSchema,
  atRiskQuerySchema,
  campusComparisonQuerySchema,
  type AnalyticsFilterInput,
  type AtRiskQuery,
  type CampusComparisonQuery,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, RequirePermission } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { AiSummaryService } from './ai-summary.js';
import { AnalyticsService } from './analytics.service.js';
import { CampusComparisonService } from './campus-comparison.service.js';

@ApiTags('Analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly ai: AiSummaryService,
    private readonly campuses: CampusComparisonService,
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
}
