import { Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  doublePeriodsQuerySchema,
  doublePeriodsSchema,
  generateTimetableSchema,
  moveLessonSchema,
  teacherAvailabilityQuerySchema,
  teacherAvailabilitySchema,
  timetableCheckQuerySchema,
  timetableListQuerySchema,
  type DoublePeriodsInput,
  type DoublePeriodsQuery,
  type GenerateTimetableInput,
  type MoveLessonInput,
  type TeacherAvailabilityInput,
  type TeacherAvailabilityQuery,
  type TimetableCheckQuery,
  type TimetableListQuery,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { TimetableSetupService } from './timetable-setup.service.js';
import { TimetableService } from './timetable.service.js';

const uuid = new ParseUUIDPipe();

/** What the solver must respect: teacher availability and double periods (`timetable:configure`). */
@ApiTags('Timetable')
@Controller('timetables/setup')
export class TimetableSetupController {
  constructor(private readonly setup: TimetableSetupService) {}

  @Get('availability')
  @RequirePermission('timetable:configure')
  availability(@Scope() scope: DataScope, @ZodQuery(teacherAvailabilityQuerySchema) q: TeacherAvailabilityQuery) {
    return this.setup.availability(scope, q);
  }

  @Put('availability/:teacherId')
  @RequirePermission('timetable:configure')
  saveAvailability(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('teacherId', uuid) teacherId: string, @ZodBody(teacherAvailabilitySchema) body: TeacherAvailabilityInput) {
    return this.setup.saveAvailability(scope, user, teacherId, body);
  }

  @Get('double-periods')
  @RequirePermission('timetable:configure')
  doublePeriods(@Scope() scope: DataScope, @ZodQuery(doublePeriodsQuerySchema) q: DoublePeriodsQuery) {
    return this.setup.doublePeriods(scope, q);
  }

  @Patch('double-periods/:id')
  @RequirePermission('timetable:configure')
  setDoublePeriods(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(doublePeriodsSchema) body: DoublePeriodsInput) {
    return this.setup.setDoublePeriods(scope, id, body);
  }
}

@ApiTags('Timetable')
@Controller('timetables')
export class TimetableController {
  constructor(private readonly timetables: TimetableService) {}

  @Get('check')
  @RequirePermission('timetable:create')
  check(@Scope() scope: DataScope, @ZodQuery(timetableCheckQuerySchema) q: TimetableCheckQuery) {
    return this.timetables.check(scope, q);
  }

  /** Own lessons from the published timetable (teachers and students). */
  @Get('mine')
  @RequirePermission('timetable:view')
  mine(@CurrentUser() user: AuthenticatedUser) {
    if (!user.organizationId) throw new ForbiddenException('Timetables belong to an organization.');
    return this.timetables.mine(user.organizationId, user);
  }

  @Get()
  @RequirePermission('timetable:view')
  list(@Scope() scope: DataScope, @ZodQuery(timetableListQuerySchema) q: TimetableListQuery) {
    return this.timetables.list(scope, q);
  }

  @Post()
  @RequirePermission('timetable:create')
  generate(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(generateTimetableSchema) body: GenerateTimetableInput) {
    return this.timetables.generate(scope, user, body);
  }

  @Get(':id')
  @RequirePermission('timetable:view')
  get(@Scope() scope: DataScope, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    return this.timetables.get(scope, access, id);
  }

  @Patch(':id/entries/:entryId')
  @RequirePermission('timetable:edit')
  move(@Scope() scope: DataScope, @Param('id', uuid) id: string, @Param('entryId', uuid) entryId: string, @ZodBody(moveLessonSchema) body: MoveLessonInput) {
    return this.timetables.move(scope, id, entryId, body);
  }

  @Post(':id/publish')
  @RequirePermission('timetable:approve')
  publish(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.timetables.publish(scope, user, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('timetable:delete')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.timetables.remove(scope, id);
  }
}
