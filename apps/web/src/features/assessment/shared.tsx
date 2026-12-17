'use client';

import {
  ASSIGNMENT_STATUS_LABELS,
  EXAM_STATUS_LABELS,
  MARK_SHEET_STATUS_LABELS,
  SUBMISSION_STATUS_LABELS,
  type AssignmentStatus,
  type ExamStatus,
  type MarkSheetStatus,
  type SubmissionStatus,
} from '@school/shared';
import { Badge } from '@school/ui/display';
import { cn } from '@school/ui/lib/utils';

type BadgeVariant = 'success' | 'warning' | 'destructive' | 'info' | 'muted' | 'violet' | 'teal' | 'outline';

const EXAM_VARIANT: Record<ExamStatus, BadgeVariant> = { DRAFT: 'muted', SCHEDULED: 'info', PUBLISHED: 'success' };
const SHEET_VARIANT: Record<MarkSheetStatus, BadgeVariant> = { DRAFT: 'warning', SUBMITTED: 'violet', APPROVED: 'success' };
const SUBMISSION_VARIANT: Record<SubmissionStatus, BadgeVariant> = { PENDING: 'muted', SUBMITTED: 'info', LATE: 'warning', GRADED: 'success', MISSING: 'destructive' };

export function ExamStatusBadge({ status }: { status: ExamStatus }) {
  return <Badge variant={EXAM_VARIANT[status]}>{EXAM_STATUS_LABELS[status]}</Badge>;
}

export function SheetStatusBadge({ status }: { status: MarkSheetStatus | null }) {
  if (!status) return <Badge variant="outline">Not started</Badge>;
  return <Badge variant={SHEET_VARIANT[status]}>{MARK_SHEET_STATUS_LABELS[status]}</Badge>;
}

export function AssignmentStatusBadge({ status }: { status: AssignmentStatus }) {
  return <Badge variant={status === 'OPEN' ? 'info' : 'muted'}>{ASSIGNMENT_STATUS_LABELS[status]}</Badge>;
}

export function SubmissionStatusBadge({ status }: { status: SubmissionStatus }) {
  return <Badge variant={SUBMISSION_VARIANT[status]}>{SUBMISSION_STATUS_LABELS[status]}</Badge>;
}

export function PassBadge({ isPass, incomplete }: { isPass: boolean; incomplete?: boolean }) {
  if (incomplete) return <Badge variant="outline">Incomplete</Badge>;
  return <Badge variant={isPass ? 'success' : 'destructive'}>{isPass ? 'Pass' : 'Fail'}</Badge>;
}

/** Marks shown without trailing zeros: 45, 47.5, 33.25. */
export function formatMarks(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

export function Percent({ value, className }: { value: number | null; className?: string }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  return <span className={cn('tabular-nums', className)}>{value.toFixed(value % 1 === 0 ? 0 : 2)}%</span>;
}

/** Ordinal for ranks: 1st, 2nd, 3rd, 11th, 22nd. */
export function ordinal(n: number | null): string {
  if (n === null) return '—';
  const mod100 = n % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
