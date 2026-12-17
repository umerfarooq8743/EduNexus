import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  approvalListQuerySchema,
  approveRequestSchema,
  createWorkflowSchema,
  rejectRequestSchema,
  submitApprovalSchema,
  updateWorkflowSchema,
  workflowListQuerySchema,
  type ApprovalListQuery,
  type ApproveRequestInput,
  type CreateWorkflowInput,
  type RejectRequestInput,
  type SubmitApprovalInput,
  type UpdateWorkflowInput,
  type WorkflowListQuery,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, AuthenticatedOnly, CurrentUser, RequirePermission, type AuthenticatedUser } from '../access/access.decorators.js';
import { WorkflowsService } from './workflows.service.js';

const uuid = new ParseUUIDPipe();

/** Workflow builder: organization-level request types and their versioned approval chains. */
@ApiTags('Workflows')
@Controller('workflows')
export class WorkflowsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get('options')
  @RequirePermission('workflows:view', 'organization')
  options(@Access() access: AccessContext) {
    return this.workflows.options(access);
  }

  @Get()
  @RequirePermission('workflows:view', 'organization')
  list(@Access() access: AccessContext, @ZodQuery(workflowListQuerySchema) q: WorkflowListQuery) {
    return this.workflows.listDefinitions(access, q);
  }

  @Get(':id')
  @RequirePermission('workflows:view', 'organization')
  get(@Access() access: AccessContext, @Param('id', uuid) id: string) {
    return this.workflows.getDefinition(access, id);
  }

  @Post()
  @RequirePermission('workflows:create', 'organization')
  create(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(createWorkflowSchema) body: CreateWorkflowInput) {
    return this.workflows.createDefinition(access, user, body);
  }

  @Patch(':id')
  @RequirePermission('workflows:edit', 'organization')
  update(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(updateWorkflowSchema) body: UpdateWorkflowInput) {
    return this.workflows.updateDefinition(access, user, id, body);
  }
}

/**
 * Approval requests. Submitting, following and cancelling your own requests is self-service (allowed by
 * each workflow's requester roles); deciding needs the current step's role plus approvals:approve/reject at
 * the request's campus, and the full list needs approvals:view. All checks run in the service.
 */
@ApiTags('Approvals')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get('types')
  @AuthenticatedOnly()
  types(@Access() access: AccessContext) {
    return this.workflows.types(access);
  }

  @Get()
  @AuthenticatedOnly()
  list(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(approvalListQuerySchema) q: ApprovalListQuery) {
    return this.workflows.list(access, user, q);
  }

  @Post()
  @AuthenticatedOnly()
  submit(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(submitApprovalSchema) body: SubmitApprovalInput) {
    return this.workflows.submit(access, user, body);
  }

  @Get(':id')
  @AuthenticatedOnly()
  get(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.workflows.get(access, user, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @AuthenticatedOnly()
  approve(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(approveRequestSchema) body: ApproveRequestInput) {
    return this.workflows.decide(access, user, id, 'APPROVE', body.note ?? null);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @AuthenticatedOnly()
  reject(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(rejectRequestSchema) body: RejectRequestInput) {
    return this.workflows.decide(access, user, id, 'REJECT', body.note);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @AuthenticatedOnly()
  cancel(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(approveRequestSchema) body: ApproveRequestInput) {
    return this.workflows.cancel(access, user, id, body.note ?? null);
  }
}
