import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  addStudentGuardianSchema,
  createStudentSchema,
  guardianLinkSchema,
  linkStudentAccountSchema,
  listQuerySchema,
  promoteStudentsSchema,
  setStudentStatusSchema,
  studentImportSchema,
  studentListQuerySchema,
  studentMedicalSchema,
  transferStudentSchema,
  updateGuardianSchema,
  updateStudentSchema,
  withdrawStudentSchema,
  type AddStudentGuardianInput,
  type CreateStudentInput,
  type GuardianLinkInput,
  type LinkStudentAccountInput,
  type ListQuery,
  type PromoteStudentsInput,
  type SetStudentStatusInput,
  type StudentImportInput,
  type StudentListQuery,
  type StudentMedicalInput,
  type TransferStudentInput,
  type UpdateGuardianInput,
  type UpdateStudentInput,
  type WithdrawStudentInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, RequirePermission } from '../access/access.decorators.js';
import { CurrentViewer, type Viewer } from '../access/record-scope.js';
import { GuardiansService } from './guardians.service.js';
import { StudentAccountsService } from './student-accounts.service.js';
import { StudentImportService } from './student-import.service.js';
import { StudentsService } from './students.service.js';

@ApiTags('Students')
@Controller('students')
export class StudentsController {
  constructor(
    private readonly students: StudentsService,
    private readonly imports: StudentImportService,
    private readonly accounts: StudentAccountsService,
  ) {}

  @Get()
  @RequirePermission('students:view')
  list(@CurrentViewer() viewer: Viewer, @ZodQuery(studentListQuerySchema) q: StudentListQuery) {
    return this.students.list(viewer, q);
  }

  @Post()
  @RequirePermission('students:create')
  create(@CurrentViewer() viewer: Viewer, @ZodBody(createStudentSchema) body: CreateStudentInput) {
    return this.students.create(viewer, body);
  }

  @Get('imports')
  @RequirePermission('students:import')
  importHistory(@CurrentViewer() viewer: Viewer) {
    return this.imports.history(viewer);
  }

  /** Validate (dryRun: true) or import (dryRun: false) mapped rows. */
  @Post('import')
  @HttpCode(200)
  @RequirePermission('students:import')
  import(@CurrentViewer() viewer: Viewer, @ZodBody(studentImportSchema) body: StudentImportInput) {
    return this.imports.run(viewer, body);
  }

  @Post('promotions')
  @HttpCode(200)
  @RequirePermission('promotions:create')
  promote(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @ZodBody(promoteStudentsSchema) body: PromoteStudentsInput,
  ) {
    return this.students.promote(viewer, access, body);
  }

  @Get(':id')
  @RequirePermission('students:view')
  get(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.students.profile(viewer, access, id);
  }

  @Put(':id/account')
  @RequirePermission('students:edit')
  linkAccount(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(linkStudentAccountSchema) body: LinkStudentAccountInput,
  ) {
    return this.accounts.link(viewer, access, id, body);
  }

  @Delete(':id/account')
  @HttpCode(204)
  @RequirePermission('students:edit')
  async unlinkAccount(@CurrentViewer() viewer: Viewer, @Access() access: AccessContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.accounts.unlink(viewer, access, id);
  }

  @Get(':id/timeline')
  @RequirePermission('students:view')
  timeline(@CurrentViewer() viewer: Viewer, @Param('id', ParseUUIDPipe) id: string) {
    return this.students.timeline(viewer, id);
  }

  @Patch(':id')
  @RequirePermission('students:edit')
  update(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateStudentSchema) body: UpdateStudentInput,
  ) {
    return this.students.update(viewer, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('students:edit')
  setStatus(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(setStudentStatusSchema) body: SetStudentStatusInput,
  ) {
    return this.students.setStatus(viewer, id, body);
  }

  @Post(':id/transfer')
  @HttpCode(200)
  @RequirePermission('students:edit')
  transfer(
    @CurrentViewer() viewer: Viewer,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(transferStudentSchema) body: TransferStudentInput,
  ) {
    return this.students.transfer(viewer, access, id, body);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @RequirePermission('students:edit')
  withdraw(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(withdrawStudentSchema) body: WithdrawStudentInput,
  ) {
    return this.students.withdraw(viewer, id, body);
  }

  @Get(':id/medical')
  @RequirePermission('student_medical:view')
  medical(@CurrentViewer() viewer: Viewer, @Param('id', ParseUUIDPipe) id: string) {
    return this.students.medical(viewer, id);
  }

  @Put(':id/medical')
  @RequirePermission('student_medical:edit')
  updateMedical(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(studentMedicalSchema) body: StudentMedicalInput,
  ) {
    return this.students.updateMedical(viewer, id, body);
  }

  @Post(':id/guardians')
  @RequirePermission('guardians:create')
  addGuardian(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(addStudentGuardianSchema) body: AddStudentGuardianInput,
  ) {
    return this.students.addGuardian(viewer, id, body);
  }

  @Patch(':id/guardians/:guardianId')
  @RequirePermission('guardians:edit')
  updateGuardianLink(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('guardianId', ParseUUIDPipe) guardianId: string,
    @ZodBody(guardianLinkSchema) body: GuardianLinkInput,
  ) {
    return this.students.updateGuardianLink(viewer, id, guardianId, body);
  }

  @Delete(':id/guardians/:guardianId')
  @HttpCode(204)
  @RequirePermission('guardians:delete')
  async removeGuardian(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('guardianId', ParseUUIDPipe) guardianId: string,
  ) {
    await this.students.removeGuardian(viewer, id, guardianId);
  }
}

@ApiTags('Guardians')
@Controller('guardians')
export class GuardiansController {
  constructor(private readonly guardians: GuardiansService) {}

  @Get()
  @RequirePermission('guardians:view')
  list(@CurrentViewer() viewer: Viewer, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.guardians.list(viewer, q);
  }

  @Get(':id')
  @RequirePermission('guardians:view')
  get(@CurrentViewer() viewer: Viewer, @Param('id', ParseUUIDPipe) id: string) {
    return this.guardians.get(viewer, id);
  }

  @Patch(':id')
  @RequirePermission('guardians:edit')
  update(
    @CurrentViewer() viewer: Viewer,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateGuardianSchema) body: UpdateGuardianInput,
  ) {
    return this.guardians.update(viewer, id, body);
  }
}
