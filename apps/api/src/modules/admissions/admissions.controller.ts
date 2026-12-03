import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  admitApplicationSchema,
  applicationDecisionSchema,
  applicationListQuerySchema,
  applicationSchema,
  enquiryListQuerySchema,
  enquirySchema,
  updateApplicationSchema,
  updateEnquirySchema,
  type AdmitApplicationInput,
  type ApplicationDecisionInput,
  type ApplicationInput,
  type ApplicationListQuery,
  type EnquiryInput,
  type EnquiryListQuery,
  type UpdateApplicationInput,
  type UpdateEnquiryInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import {
  Access,
  CurrentUser,
  RequirePermission,
  Scope,
  type AuthenticatedUser,
} from '../access/access.decorators.js';
import { AdmissionsService } from './admissions.service.js';

@ApiTags('Admissions')
@Controller('admissions')
export class AdmissionsController {
  constructor(private readonly admissions: AdmissionsService) {}

  @Get('enquiries')
  @RequirePermission('admissions:view')
  enquiries(@Scope() scope: DataScope, @ZodQuery(enquiryListQuerySchema) q: EnquiryListQuery) {
    return this.admissions.listEnquiries(scope, q);
  }

  @Get('enquiries/:id')
  @RequirePermission('admissions:view')
  enquiry(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.admissions.getEnquiry(scope, id);
  }

  @Post('enquiries')
  @RequirePermission('admissions:create')
  createEnquiry(
    @Scope() scope: DataScope,
    @CurrentUser() user: AuthenticatedUser,
    @ZodBody(enquirySchema) body: EnquiryInput,
  ) {
    return this.admissions.createEnquiry(scope, user.id, body);
  }

  @Patch('enquiries/:id')
  @RequirePermission('admissions:edit')
  updateEnquiry(
    @Scope() scope: DataScope,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateEnquirySchema) body: UpdateEnquiryInput,
  ) {
    return this.admissions.updateEnquiry(scope, id, body);
  }

  @Delete('enquiries/:id')
  @HttpCode(204)
  @RequirePermission('admissions:delete')
  async removeEnquiry(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    await this.admissions.removeEnquiry(scope, id);
  }

  @Get('applications')
  @RequirePermission('admissions:view')
  applications(@Scope() scope: DataScope, @ZodQuery(applicationListQuerySchema) q: ApplicationListQuery) {
    return this.admissions.listApplications(scope, q);
  }

  @Get('pipeline')
  @RequirePermission('admissions:view')
  pipeline(@Scope() scope: DataScope) {
    return this.admissions.pipeline(scope);
  }

  @Get('applications/:id')
  @RequirePermission('admissions:view')
  application(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.admissions.getApplication(scope, id);
  }

  @Post('applications')
  @RequirePermission('admissions:create')
  createApplication(@Scope() scope: DataScope, @ZodBody(applicationSchema) body: ApplicationInput) {
    return this.admissions.createApplication(scope, body);
  }

  @Patch('applications/:id')
  @RequirePermission('admissions:edit')
  updateApplication(
    @Scope() scope: DataScope,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateApplicationSchema) body: UpdateApplicationInput,
  ) {
    return this.admissions.updateApplication(scope, id, body);
  }

  /** The permission for each decision (approve/reject/edit) is checked at the application's campus. */
  @Post('applications/:id/decision')
  @HttpCode(200)
  @RequirePermission('admissions:view')
  decide(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(applicationDecisionSchema) body: ApplicationDecisionInput,
  ) {
    return this.admissions.decide(scope, access, user.id, id, body);
  }

  @Post('applications/:id/admit')
  @HttpCode(200)
  @RequirePermission('students:create')
  admit(
    @Scope() scope: DataScope,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(admitApplicationSchema) body: AdmitApplicationInput,
  ) {
    return this.admissions.admit(scope, id, body);
  }
}
