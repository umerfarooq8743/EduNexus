'use client';

import Link from 'next/link';
import { APPROVAL_STATUS_LABELS, type ApprovalStatus } from '@school/shared';
import { Badge } from '@school/ui/display';
import type { WorkflowLink } from './types';

const VARIANT: Record<ApprovalStatus, 'warning' | 'success' | 'destructive' | 'muted'> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'muted',
};

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  return <Badge variant={VARIANT[status]}>{APPROVAL_STATUS_LABELS[status]}</Badge>;
}

/** On a module record (purchase order, expense, …): where its workflow approval stands, with a link to the request. */
export function WorkflowNotice({ workflow, className }: { workflow: WorkflowLink | null | undefined; className?: string }) {
  if (!workflow) return null;
  const link = (
    <Link href={`/approvals/${workflow.requestId}`} className="underline underline-offset-2 hover:text-foreground" onClick={(e) => e.stopPropagation()}>
      {workflow.number}
    </Link>
  );
  return (
    <p className={className ?? 'max-w-56 whitespace-normal text-xs text-muted-foreground'}>
      {workflow.status === 'PENDING' && workflow.waitingFor ? (
        <>
          Waiting for: {workflow.waitingFor.step} ({workflow.waitingFor.role}) · {link}
        </>
      ) : (
        <>
          {workflow.workflow}: {workflow.statusLabel.toLowerCase()} · {link}
        </>
      )}
    </p>
  );
}
