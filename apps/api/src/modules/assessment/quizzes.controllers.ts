import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  bankItemSchema,
  bankListQuerySchema,
  createQuizSchema,
  fromBankSchema,
  gradeAttemptSchema,
  quizListQuerySchema,
  quizQuestionSchema,
  reorderQuestionsSchema,
  saveAnswersSchema,
  updateBankItemSchema,
  updateQuizSchema,
  type BankItemInput,
  type BankListQuery,
  type CreateQuizInput,
  type FromBankInput,
  type GradeAttemptInput,
  type QuizListQuery,
  type QuizQuestionInput,
  type ReorderQuestionsInput,
  type SaveAnswersInput,
  type UpdateBankItemInput,
  type UpdateQuizInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, RequirePermission } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { QuestionBankService } from './question-bank.service.js';
import { QuizAttemptsService } from './quiz-attempts.service.js';
import { QuizzesService } from './quizzes.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Quizzes')
@Controller('question-bank')
export class QuestionBankController {
  constructor(private readonly bank: QuestionBankService) {}

  @Get()
  @RequirePermission('quizzes:create')
  list(@CurrentViewer() viewer: Viewer, @ZodQuery(bankListQuerySchema) q: BankListQuery) {
    return this.bank.list(viewer, q);
  }

  @Post()
  @RequirePermission('quizzes:create')
  create(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(bankItemSchema) body: BankItemInput) {
    return this.bank.create(viewer, access, body);
  }

  @Patch(':id')
  @RequirePermission('quizzes:edit')
  update(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(updateBankItemSchema) body: UpdateBankItemInput) {
    return this.bank.update(viewer, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('quizzes:delete')
  async archive(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    await this.bank.archive(viewer, id);
  }
}

@ApiTags('Quizzes')
@Controller('quizzes')
export class QuizzesController {
  constructor(
    private readonly quizzes: QuizzesService,
    private readonly attempts: QuizAttemptsService,
  ) {}

  @Get()
  @RequirePermission('quizzes:view')
  list(@CurrentViewer() viewer: Viewer, @ZodQuery(quizListQuerySchema) q: QuizListQuery) {
    return this.quizzes.list(viewer, q);
  }

  /** Quizzes for the student linked to the signed-in account. */
  @Get('my')
  @RequirePermission('quizzes:view')
  my(@CurrentViewer() viewer: Viewer) {
    return this.attempts.my(viewer);
  }

  @Get('options')
  @RequirePermission('quizzes:create')
  options(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext) {
    return this.quizzes.options(viewer, access);
  }

  @Get(':id')
  @RequirePermission('quizzes:view')
  get(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.quizzes.get(viewer, id);
  }

  @Post()
  @RequirePermission('quizzes:create')
  create(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @ZodBody(createQuizSchema) body: CreateQuizInput) {
    return this.quizzes.create(viewer, access, body);
  }

  @Patch(':id')
  @RequirePermission('quizzes:edit')
  update(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(updateQuizSchema) body: UpdateQuizInput) {
    return this.quizzes.update(viewer, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('quizzes:delete')
  async remove(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    await this.quizzes.remove(viewer, id);
  }

  @Post(':id/questions')
  @RequirePermission('quizzes:edit')
  addQuestion(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(quizQuestionSchema) body: QuizQuestionInput) {
    return this.quizzes.addQuestion(viewer, id, body);
  }

  @Post(':id/questions/from-bank')
  @RequirePermission('quizzes:edit')
  fromBank(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(fromBankSchema) body: FromBankInput) {
    return this.quizzes.addFromBank(viewer, id, body);
  }

  @Put(':id/questions/order')
  @RequirePermission('quizzes:edit')
  reorder(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(reorderQuestionsSchema) body: ReorderQuestionsInput) {
    return this.quizzes.reorder(viewer, id, body);
  }

  @Patch(':id/questions/:questionId')
  @RequirePermission('quizzes:edit')
  updateQuestion(
    @CurrentViewer() viewer: Viewer,
    @Param('id', uuid) id: string,
    @Param('questionId', uuid) questionId: string,
    @ZodBody(quizQuestionSchema) body: QuizQuestionInput,
  ) {
    return this.quizzes.updateQuestion(viewer, id, questionId, body);
  }

  @Delete(':id/questions/:questionId')
  @HttpCode(204)
  @RequirePermission('quizzes:edit')
  async removeQuestion(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @Param('questionId', uuid) questionId: string) {
    await this.quizzes.removeQuestion(viewer, id, questionId);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('quizzes:edit')
  publish(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.quizzes.publish(viewer, id);
  }

  @Post(':id/close')
  @HttpCode(200)
  @RequirePermission('quizzes:edit')
  close(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.quizzes.close(viewer, id);
  }

  @Get(':id/results')
  @RequirePermission('quizzes:view')
  results(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.quizzes.results(viewer, id);
  }

  /** A student starts (or resumes) an attempt. */
  @Post(':id/attempts')
  @RequirePermission('quizzes:view')
  start(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.attempts.start(viewer, id);
  }
}

@ApiTags('Quizzes')
@Controller('quiz-attempts')
export class QuizAttemptsController {
  constructor(private readonly attempts: QuizAttemptsService) {}

  @Get(':id')
  @RequirePermission('quizzes:view')
  get(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    return this.attempts.get(viewer, access, id);
  }

  @Put(':id/answers')
  @RequirePermission('quizzes:view')
  save(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(saveAnswersSchema) body: SaveAnswersInput) {
    return this.attempts.save(viewer, id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermission('quizzes:view')
  submit(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string) {
    return this.attempts.submit(viewer, id);
  }

  @Put(':id/grades')
  @RequirePermission('quizzes:edit')
  grade(@CurrentViewer() viewer: Viewer, @Param('id', uuid) id: string, @ZodBody(gradeAttemptSchema) body: GradeAttemptInput) {
    return this.attempts.grade(viewer, id, body);
  }
}
