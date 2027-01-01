import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  assignmentListQuerySchema,
  assignmentSchema,
  createExamSchema,
  examListQuerySchema,
  examPaperSchema,
  examStatusSchema,
  gradeSubmissionsSchema,
  markSheetListQuerySchema,
  papersFromCurriculumSchema,
  reopenMarkSheetSchema,
  resultsQuerySchema,
  reviewMarkSheetSchema,
  saveMarksSchema,
  updateAssignmentSchema,
  updateExamPaperSchema,
  updateExamSchema,
  withdrawResultsSchema,
  type AssignmentInput,
  type AssignmentListQuery,
  type CreateExamInput,
  type ExamListQuery,
  type ExamPaperInput,
  type ExamStatusInput,
  type GradeSubmissionsInput,
  type MarkSheetListQuery,
  type PapersFromCurriculumInput,
  type ReopenMarkSheetInput,
  type ResultsQuery,
  type ReviewMarkSheetInput,
  type SaveMarksInput,
  type UpdateAssignmentInput,
  type UpdateExamInput,
  type UpdateExamPaperInput,
  type WithdrawResultsInput,
  reportCardsQuerySchema,
  termResultSchema,
  updateTermResultSchema,
  type ReportCardsQuery,
  type TermResultInput,
  type UpdateTermResultInput,
} from '@school/validation';
import type { Response } from 'express';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { AssignmentsService } from './assignments.service.js';
import { ExamsService } from './exams.service.js';
import { MarksService } from './marks.service.js';
import { PDF_TYPE } from './report-card-pdf.js';
import { ReportCardPdfService } from './report-card-pdf.service.js';
import { ResultsService } from './results.service.js';
import { TermResultsService } from './term-results.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Examinations')
@Controller('exams')
export class ExamsController {
  constructor(private readonly exams: ExamsService) {}

  @Get()
  @RequirePermission('exams:view')
  list(@Scope() scope: DataScope, @ZodQuery(examListQuerySchema) q: ExamListQuery) {
    return this.exams.list(scope, q);
  }

  @Get(':id')
  @RequirePermission('exams:view')
  get(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.exams.get(scope, id);
  }

  @Post()
  @RequirePermission('exams:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(createExamSchema) body: CreateExamInput) {
    return this.exams.create(scope, user.id, body);
  }

  @Patch(':id')
  @RequirePermission('exams:edit')
  update(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateExamSchema) body: UpdateExamInput) {
    return this.exams.update(scope, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('exams:edit')
  setStatus(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(examStatusSchema) body: ExamStatusInput) {
    return this.exams.setStatus(scope, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('exams:delete')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.exams.remove(scope, id);
  }

  @Post(':id/papers')
  @RequirePermission('exams:edit')
  addPaper(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(examPaperSchema) body: ExamPaperInput) {
    return this.exams.addPaper(scope, id, body);
  }

  @Post(':id/papers/from-curriculum')
  @RequirePermission('exams:edit')
  addFromCurriculum(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(papersFromCurriculumSchema) body: PapersFromCurriculumInput) {
    return this.exams.addPapersFromCurriculum(scope, id, body);
  }

  @Patch(':id/papers/:paperId')
  @RequirePermission('exams:edit')
  updatePaper(@Scope() scope: DataScope, @Param('id', uuid) id: string, @Param('paperId', uuid) paperId: string, @ZodBody(updateExamPaperSchema) body: UpdateExamPaperInput) {
    return this.exams.updatePaper(scope, id, paperId, body);
  }

  @Delete(':id/papers/:paperId')
  @HttpCode(204)
  @RequirePermission('exams:edit')
  async removePaper(@Scope() scope: DataScope, @Param('id', uuid) id: string, @Param('paperId', uuid) paperId: string) {
    await this.exams.removePaper(scope, id, paperId);
  }
}

@ApiTags('Marks')
@Controller('marks')
export class MarksController {
  constructor(private readonly marks: MarksService) {}

  @Get('sheets')
  @RequirePermission('marks:view')
  sheets(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodQuery(markSheetListQuerySchema) q: MarkSheetListQuery) {
    return this.marks.sheets(viewer, access, q);
  }

  @Get('sheets/:paperId/:sectionId')
  @RequirePermission('marks:view')
  sheet(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('paperId', uuid) paperId: string, @Param('sectionId', uuid) sectionId: string) {
    return this.marks.sheet(viewer, access, paperId, sectionId);
  }

  @Put('sheets/:paperId/:sectionId')
  @RequirePermission('marks:create')
  save(@CurrentViewer() viewer: Viewer, @Param('paperId', uuid) paperId: string, @Param('sectionId', uuid) sectionId: string, @ZodBody(saveMarksSchema) body: SaveMarksInput) {
    return this.marks.save(viewer, paperId, sectionId, body);
  }

  @Post('sheets/:paperId/:sectionId/submit')
  @HttpCode(200)
  @RequirePermission('marks:create')
  submit(@CurrentViewer() viewer: Viewer, @Param('paperId', uuid) paperId: string, @Param('sectionId', uuid) sectionId: string) {
    return this.marks.submit(viewer, paperId, sectionId);
  }

  @Post('sheets/:paperId/:sectionId/review')
  @HttpCode(200)
  @RequirePermission('marks:view')
  review(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('paperId', uuid) paperId: string,
    @Param('sectionId', uuid) sectionId: string,
    @ZodBody(reviewMarkSheetSchema) body: ReviewMarkSheetInput,
  ) {
    return this.marks.review(viewer, access, paperId, sectionId, body);
  }

  @Post('sheets/:paperId/:sectionId/reopen')
  @HttpCode(200)
  @RequirePermission('marks:view')
  reopen(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('paperId', uuid) paperId: string,
    @Param('sectionId', uuid) sectionId: string,
    @ZodBody(reopenMarkSheetSchema) body: ReopenMarkSheetInput,
  ) {
    return this.marks.reopen(viewer, access, paperId, sectionId, body);
  }
}

@ApiTags('Results')
@Controller('results')
export class ResultsController {
  constructor(private readonly results: ResultsService) {}

  @Get('exams/:examId/readiness')
  @RequirePermission('results:view')
  readiness(@CurrentViewer() viewer: Viewer, @Param('examId', uuid) examId: string) {
    return this.results.readiness(viewer, examId);
  }

  @Get('exams/:examId')
  @RequirePermission('results:view')
  forExam(@CurrentViewer() viewer: Viewer, @Param('examId', uuid) examId: string, @ZodQuery(resultsQuerySchema) q: ResultsQuery) {
    return this.results.results(viewer, examId, q);
  }

  @Post('exams/:examId/publish')
  @HttpCode(200)
  @RequirePermission('results:approve')
  publish(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('examId', uuid) examId: string) {
    return this.results.publish(viewer, access, examId);
  }

  @Post('exams/:examId/withdraw')
  @HttpCode(200)
  @RequirePermission('results:reject')
  withdraw(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('examId', uuid) examId: string, @ZodBody(withdrawResultsSchema) body: WithdrawResultsInput) {
    return this.results.withdraw(viewer, access, examId, body);
  }

  @Get('students/:studentId')
  @RequirePermission('results:view')
  student(@CurrentViewer() viewer: Viewer, @Param('studentId', uuid) studentId: string) {
    return this.results.studentResults(viewer, studentId);
  }
}

/** Send a generated PDF as a download that is never cached. */
function sendPdf(res: Response, file: { filename: string; data: Buffer }) {
  res.attachment(file.filename);
  res.setHeader('cache-control', 'private, no-store');
  return new StreamableFile(file.data, { type: PDF_TYPE, length: file.data.length });
}

@ApiTags('Report cards')
@Controller('report-cards')
export class ReportCardsController {
  constructor(
    private readonly results: ResultsService,
    private readonly pdf: ReportCardPdfService,
  ) {}

  /** One student's card, or a whole section's (one page each), as a PDF made on the server. Audited as an export. */
  @Post(':examId/pdf')
  @HttpCode(200)
  @RequirePermission('report_cards:download')
  async reportCardsPdf(@CurrentViewer() viewer: Viewer, @Param('examId', uuid) examId: string, @ZodBody(reportCardsQuerySchema) body: ReportCardsQuery, @Res({ passthrough: true }) res: Response) {
    return sendPdf(res, await this.pdf.exam(viewer, examId, body));
  }

  @Get(':examId/students/:studentId')
  @RequirePermission('report_cards:view')
  reportCard(@CurrentViewer() viewer: Viewer, @Param('examId', uuid) examId: string, @Param('studentId', uuid) studentId: string) {
    return this.results.reportCard(viewer, examId, studentId);
  }

  /** Every published card of one section, for printing together. */
  @Get(':examId')
  @RequirePermission('report_cards:view')
  reportCards(@CurrentViewer() viewer: Viewer, @Param('examId', uuid) examId: string, @ZodQuery(reportCardsQuerySchema) q: ReportCardsQuery) {
    return this.results.reportCards(viewer, examId, q);
  }
}

@ApiTags('Results')
@Controller('term-results')
export class TermResultsController {
  constructor(
    private readonly terms: TermResultsService,
    private readonly pdf: ReportCardPdfService,
  ) {}

  @Get()
  @RequirePermission('results:view')
  list(@CurrentViewer() viewer: Viewer, @ZodQuery(examListQuerySchema) q: ExamListQuery) {
    return this.terms.list(viewer, q);
  }

  @Post()
  @RequirePermission('exams:create')
  create(@CurrentViewer() viewer: Viewer, @ZodBody(termResultSchema) body: TermResultInput) {
    return this.terms.create(viewer, body);
  }

  @Get('students/:studentId')
  @RequirePermission('results:view')
  student(@CurrentViewer() viewer: Viewer, @Param('studentId', uuid) studentId: string) {
    return this.terms.studentResults(viewer, studentId);
  }

  @Get(':id')
  @RequirePermission('results:view')
  get(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.terms.get(viewer, id);
  }

  @Put(':id')
  @RequirePermission('exams:edit')
  update(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(updateTermResultSchema) body: UpdateTermResultInput) {
    return this.terms.update(viewer, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('exams:delete')
  async remove(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    await this.terms.remove(viewer, id);
  }

  @Get(':id/results')
  @RequirePermission('results:view')
  results(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.terms.results(viewer, id);
  }

  @Get(':id/report-cards')
  @RequirePermission('report_cards:view')
  reportCards(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodQuery(reportCardsQuerySchema) q: ReportCardsQuery) {
    return this.terms.reportCards(viewer, id, q);
  }

  @Post(':id/report-cards/pdf')
  @HttpCode(200)
  @RequirePermission('report_cards:download')
  async reportCardsPdf(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(reportCardsQuerySchema) body: ReportCardsQuery, @Res({ passthrough: true }) res: Response) {
    return sendPdf(res, await this.pdf.term(viewer, id, body));
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('results:approve')
  publish(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.terms.publish(viewer, id);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @RequirePermission('results:reject')
  withdraw(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(withdrawResultsSchema) body: WithdrawResultsInput) {
    return this.terms.withdraw(viewer, id, body);
  }
}

@ApiTags('Assignments')
@Controller('assignments')
export class AssignmentsController {
  constructor(private readonly assignments: AssignmentsService) {}

  @Get()
  @RequirePermission('assignments:view')
  list(@CurrentViewer() viewer: Viewer, @ZodQuery(assignmentListQuerySchema) q: AssignmentListQuery) {
    return this.assignments.list(viewer, q);
  }

  @Get('options')
  @RequirePermission('assignments:create')
  options(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext) {
    return this.assignments.options(viewer, access);
  }

  @Get(':id')
  @RequirePermission('assignments:view')
  get(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.assignments.get(viewer, id);
  }

  @Post()
  @RequirePermission('assignments:create')
  create(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(assignmentSchema) body: AssignmentInput) {
    return this.assignments.create(viewer, access, body);
  }

  @Patch(':id')
  @RequirePermission('assignments:edit')
  update(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(updateAssignmentSchema) body: UpdateAssignmentInput) {
    return this.assignments.update(viewer, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('assignments:delete')
  async remove(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    await this.assignments.remove(viewer, id);
  }

  @Put(':id/submissions')
  @RequirePermission('assignments:edit')
  grade(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(gradeSubmissionsSchema) body: GradeSubmissionsInput) {
    return this.assignments.grade(viewer, id, body);
  }
}
