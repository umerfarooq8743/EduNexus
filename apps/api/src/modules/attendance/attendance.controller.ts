import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  attendanceDayQuerySchema,
  attendanceDefaultersQuerySchema,
  attendanceRangeQuerySchema,
  correctionDecisionSchema,
  correctionListQuerySchema,
  correctionRequestSchema,
  markAttendanceSchema,
  type AttendanceDayQuery,
  type AttendanceDefaultersQuery,
  type AttendanceRangeQuery,
  type CorrectionDecisionInput,
  type CorrectionListQuery,
  type CorrectionRequestInput,
  type MarkAttendanceInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, RequirePermission } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { AttendanceService } from './attendance.service.js';

@ApiTags('Student attendance')
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('overview')
  @RequirePermission('student_attendance:view')
  overview(@CurrentViewer() viewer: Viewer, @ZodQuery(attendanceDayQuerySchema) q: AttendanceDayQuery) {
    return this.attendance.overview(viewer, q.date);
  }

  @Get('defaulters')
  @RequirePermission('student_attendance:view')
  defaulters(@CurrentViewer() viewer: Viewer, @ZodQuery(attendanceDefaultersQuerySchema) q: AttendanceDefaultersQuery) {
    return this.attendance.defaulters(viewer, q);
  }

  @Get('sections/:sectionId')
  @RequirePermission('student_attendance:view')
  register(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @ZodQuery(attendanceDayQuerySchema) q: AttendanceDayQuery,
  ) {
    return this.attendance.register(viewer, access, sectionId, q.date);
  }

  @Put('sections/:sectionId')
  @RequirePermission('student_attendance:create')
  mark(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @ZodBody(markAttendanceSchema) body: MarkAttendanceInput,
  ) {
    return this.attendance.mark(viewer, access, sectionId, body);
  }

  /** The signed-in teacher's timetabled lessons on a date, for marking period attendance. */
  @Get('my-lessons')
  @RequirePermission('student_attendance:create')
  myLessons(@CurrentViewer() viewer: Viewer, @ZodQuery(attendanceDayQuerySchema) q: AttendanceDayQuery) {
    return this.attendance.myLessons(viewer, q.date);
  }

  @Get('sections/:sectionId/periods')
  @RequirePermission('student_attendance:view')
  periodPlan(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @ZodQuery(attendanceDayQuerySchema) q: AttendanceDayQuery,
  ) {
    return this.attendance.periodPlan(viewer, access, sectionId, q.date);
  }

  @Get('sections/:sectionId/period-report')
  @RequirePermission('student_attendance:view')
  periodReport(
    @CurrentViewer() viewer: Viewer,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @ZodQuery(attendanceDayQuerySchema) q: AttendanceDayQuery,
  ) {
    return this.attendance.periodReport(viewer, sectionId, q.date);
  }

  @Get('sections/:sectionId/periods/:periodId')
  @RequirePermission('student_attendance:view')
  periodRegister(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @ZodQuery(attendanceDayQuerySchema) q: AttendanceDayQuery,
  ) {
    return this.attendance.periodRegister(viewer, access, sectionId, periodId, q.date);
  }

  @Put('sections/:sectionId/periods/:periodId')
  @RequirePermission('student_attendance:create')
  markPeriod(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @ZodBody(markAttendanceSchema) body: MarkAttendanceInput,
  ) {
    return this.attendance.markPeriod(viewer, access, sectionId, periodId, body);
  }

  @Get('sections/:sectionId/report')
  @RequirePermission('student_attendance:view')
  sectionReport(
    @CurrentViewer() viewer: Viewer,
    @Param('sectionId', ParseUUIDPipe) sectionId: string,
    @ZodQuery(attendanceRangeQuerySchema) q: AttendanceRangeQuery,
  ) {
    return this.attendance.sectionReport(viewer, sectionId, q);
  }

  @Get('students/:studentId')
  @RequirePermission('student_attendance:view')
  student(
    @CurrentViewer() viewer: Viewer,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @ZodQuery(attendanceRangeQuerySchema) q: AttendanceRangeQuery,
  ) {
    return this.attendance.student(viewer, studentId, q);
  }

  @Get('corrections')
  @RequirePermission('student_attendance:view')
  corrections(@CurrentViewer() viewer: Viewer, @ZodQuery(correctionListQuerySchema) q: CorrectionListQuery) {
    return this.attendance.listCorrections(viewer, q);
  }

  @Post('corrections')
  @RequirePermission('student_attendance:create')
  requestCorrection(@CurrentViewer() viewer: Viewer, @ZodBody(correctionRequestSchema) body: CorrectionRequestInput) {
    return this.attendance.requestCorrection(viewer, body);
  }

  /** Approve or reject; the matching permission is checked at the record's campus. */
  @Post('corrections/:id/decision')
  @HttpCode(200)
  @RequirePermission('student_attendance:view')
  decide(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(correctionDecisionSchema) body: CorrectionDecisionInput,
  ) {
    return this.attendance.decideCorrection(viewer, access, id, body);
  }
}
