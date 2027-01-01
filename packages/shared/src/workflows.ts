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

/** Module approval points a workflow can be attached to ("applies to"). */
export const WORKFLOW_MODULES = ['PURCHASE_ORDER', 'EXPENSE', 'FEE_CONCESSION', 'LEAVE_REQUEST', 'FEE_REFUND', 'ATTENDANCE_CORRECTION', 'MARK_SHEET'] as const;
export type WorkflowModule = (typeof WORKFLOW_MODULES)[number];
export const WORKFLOW_MODULE_LABELS: Record<WorkflowModule, string> = {
  PURCHASE_ORDER: 'Purchase orders',
  EXPENSE: 'Expense requests',
  FEE_CONCESSION: 'Fee concessions',
  LEAVE_REQUEST: 'Leave requests',
  FEE_REFUND: 'Fee refunds',
  ATTENDANCE_CORRECTION: 'Attendance corrections',
  MARK_SHEET: 'Mark sheets',
};
/** Whether the module's records carry an amount that amount-based steps can use. */
export const WORKFLOW_MODULE_HAS_AMOUNT: Record<WorkflowModule, boolean> = {
  PURCHASE_ORDER: true,
  EXPENSE: true,
  FEE_CONCESSION: false,
  LEAVE_REQUEST: false,
  FEE_REFUND: true,
  ATTENDANCE_CORRECTION: false,
  MARK_SHEET: false,
};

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
