'use client';

import { APPROVAL_STATUS_LABELS, type ApprovalStatus } from '@school/shared';
import { Badge } from '@school/ui/display';

const VARIANT: Record<ApprovalStatus, 'warning' | 'success' | 'destructive' | 'muted'> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'muted',
};

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  return <Badge variant={VARIANT[status]}>{APPROVAL_STATUS_LABELS[status]}</Badge>;
}
