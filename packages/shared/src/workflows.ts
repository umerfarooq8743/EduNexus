export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

export const APPROVAL_ACTION_LABELS = {
  SUBMITTED: 'Submitted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
} as const;
export type ApprovalActionType = keyof typeof APPROVAL_ACTION_LABELS;

/** One step of an approval chain. */
export interface WorkflowStep {
  name: string;
  roleId: string;
  /** The step applies only when the request amount is at least this much. */
  minAmount?: number | null;
}

/** Steps that apply to a request: amount-conditioned steps are skipped below their threshold. */
export function applicableSteps(steps: readonly WorkflowStep[], amount: number | null | undefined): WorkflowStep[] {
  return steps.filter((s) => s.minAmount == null || (amount != null && amount >= s.minAmount));
}
