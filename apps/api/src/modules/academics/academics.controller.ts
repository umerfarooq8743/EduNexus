import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  academicsListQuerySchema,
  classSubjectSchema,
  teachingAssignmentSchema,
  updateClassSubjectSchema,
  type AcademicsListQuery,
  type ClassSubjectInput,
  type TeachingAssignmentInput,
  type UpdateClassSubjectInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { RequirePermission, Scope } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { AcademicsService } from './academics.service.js';

const UUID = /^[0-9a-f-]{36}$/i;

@ApiTags('Academics')
@Controller('academics')
export class AcademicsController {
  constructor(private readonly academics: AcademicsService) {}

  @Get('options')
  @RequirePermission('academics:view')
  options(@CurrentViewer() viewer: Viewer) {
    return this.academics.options(viewer);
  }

  @Get('teachers')
  @RequirePermission('academics:view')
  teachers(@Scope() scope: DataScope) {
    return this.academics.teachers(scope);
  }

  @Get('subjects')
  @RequirePermission('academics:view')
  subjects(@Scope() scope: DataScope) {
    return this.academics.subjects(scope);
  }

  @Get('class-subjects')
  @RequirePermission('academics:view')
  classSubjects(@Scope() scope: DataScope, @Query('classId') classId?: string) {
    return this.academics.listClassSubjects(scope, classId && UUID.test(classId) ? classId : undefined);
  }

  @Post('class-subjects')
  @RequirePermission('academics:create')
  createClassSubject(@Scope() scope: DataScope, @ZodBody(classSubjectSchema) body: ClassSubjectInput) {
    return this.academics.createClassSubject(scope, body);
  }

  @Patch('class-subjects/:id')
  @RequirePermission('academics:edit')
  updateClassSubject(
    @Scope() scope: DataScope,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateClassSubjectSchema) body: UpdateClassSubjectInput,
  ) {
    return this.academics.updateClassSubject(scope, id, body);
  }

  @Delete('class-subjects/:id')
  @HttpCode(204)
  @RequirePermission('academics:delete')
  async removeClassSubject(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    await this.academics.removeClassSubject(scope, id);
  }

  @Get('teaching-assignments')
  @RequirePermission('academics:view')
  assignments(@CurrentViewer() viewer: Viewer, @ZodQuery(academicsListQuerySchema) q: AcademicsListQuery) {
    return this.academics.listAssignments(viewer, q);
  }

  @Post('teaching-assignments')
  @RequirePermission('academics:create')
  createAssignment(@Scope() scope: DataScope, @ZodBody(teachingAssignmentSchema) body: TeachingAssignmentInput) {
    return this.academics.createAssignment(scope, body);
  }

  @Delete('teaching-assignments/:id')
  @HttpCode(204)
  @RequirePermission('academics:delete')
  async removeAssignment(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    await this.academics.removeAssignment(scope, id);
  }
}
