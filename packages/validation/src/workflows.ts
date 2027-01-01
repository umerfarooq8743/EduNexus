import { z } from 'zod';
import { APPROVAL_STATUSES, WORKFLOW_MODULES } from '@school/shared';
import { idSchema, listQuerySchema, optionalText, queryBoolean, requiredText } from './common.js';

const amount = z.coerce.number().min(0, 'Amount can’t be negative').max(999_999_999_999, 'Amount is too large');

export const workflowStepSchema = z.object({
  name: requiredText('Step name', 120),
  roleId: idSchema,
  minAmount: amount.nullish(),
});
export type WorkflowStepInput = z.infer<typeof workflowStepSchema>;

const steps = z.array(workflowStepSchema).min(1, 'Add at least one approval step').max(10, 'At most 10 steps');

export const createWorkflowSchema = z.object({
  name: requiredText('Name', 120),
  description: optionalText(500),
  requesterRoleIds: z.array(idSchema).max(30).default([]),
  usesAmount: z.boolean().default(false),
  /** Run this workflow for a module's own approvals (purchase orders, expenses, …) instead of hand-submitted requests. */
  appliesTo: z.enum(WORKFLOW_MODULES).nullish(),
  steps,
});
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;

export const updateWorkflowSchema = z.object({
  name: requiredText('Name', 120).optional(),
  description: optionalText(500),
  requesterRoleIds: z.array(idSchema).max(30).optional(),
  usesAmount: z.boolean().optional(),
  appliesTo: z.enum(WORKFLOW_MODULES).nullable().optional(),
  isActive: z.boolean().optional(),
  /** Changing the chain publishes a new version; requests already submitted keep theirs. */
  steps: steps.optional(),
});
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;

export const workflowListQuerySchema = listQuerySchema.extend({ isActive: queryBoolean.optional() });
export type WorkflowListQuery = z.infer<typeof workflowListQuerySchema>;

export const submitApprovalSchema = z.object({
  definitionId: idSchema,
  campusId: idSchema,
  title: requiredText('Title', 160),
  details: optionalText(4000),
  amount: amount.nullish(),
});
export type SubmitApprovalInput = z.infer<typeof submitApprovalSchema>;

export const approveRequestSchema = z.object({ note: optionalText(1000) });
export type ApproveRequestInput = z.infer<typeof approveRequestSchema>;

export const rejectRequestSchema = z.object({ note: requiredText('Reason', 1000) });
export type RejectRequestInput = z.infer<typeof rejectRequestSchema>;

export const approvalListQuerySchema = listQuerySchema.extend({
  box: z.enum(['inbox', 'mine', 'all']).default('inbox'),
  status: z.enum(APPROVAL_STATUSES).optional(),
  campusId: idSchema.optional(),
});
export type ApprovalListQuery = z.infer<typeof approvalListQuerySchema>;
