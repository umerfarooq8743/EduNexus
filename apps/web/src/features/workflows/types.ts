import type { ApprovalActionType, ApprovalStatus, WorkflowModule } from '@school/shared';

/** The workflow request behind a module record, as module APIs return it. */
export interface WorkflowLink {
  requestId: string;
  number: string;
  workflow: string;
  status: ApprovalStatus;
  statusLabel: string;
  waitingFor: { step: string; role: string } | null;
}

export interface WorkflowStepView {
  name: string;
  roleId: string;
  roleName: string;
  minAmount: number | null;
}

export interface WorkflowRow {
  id: string;
  name: string;
  description: string | null;
  usesAmount: boolean;
  isActive: boolean;
  appliesTo: WorkflowModule | null;
  appliesToLabel: string | null;
  version: number;
  requesterRoles: { id: string; name: string }[];
  steps: WorkflowStepView[];
  requests: number;
  updatedAt: string;
}

export interface WorkflowDetail extends Omit<WorkflowRow, 'requests' | 'updatedAt'> {
  requesterRoleIds: string[];
  createdBy: string;
  versions: { version: number; steps: WorkflowStepView[]; createdBy: string; createdAt: string }[];
}

export interface RequestType {
  id: string;
  name: string;
  description: string | null;
  usesAmount: boolean;
  campusIds: string[];
  steps: { name: string; roleName: string; minAmount: number | null }[];
}

export interface ApprovalRow {
  id: string;
  number: string;
  title: string;
  type: string;
  amount: number | null;
  status: ApprovalStatus;
  statusLabel: string;
  campus: { id: string; name: string; code: string };
  requestedBy: { id: string; name: string };
  submittedAt: string;
  decidedAt: string | null;
  step: number | null;
  stepCount: number;
  waitingFor: { step: string; role: string } | null;
  source: { module: WorkflowModule; label: string } | null;
}

export interface ApprovalDetail extends ApprovalRow {
  details: string | null;
  version: number;
  steps: { name: string; role: string; minAmount: number | null; state: 'APPROVED' | 'CURRENT' | 'REJECTED' | 'WAITING' }[];
  history: { id: string; action: ApprovalActionType; step: string | null; actor: string; note: string | null; at: string }[];
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
}
