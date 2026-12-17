'use client';

import { useQuery } from '@tanstack/react-query';
import {
  EMPLOYEE_STATUS_LABELS,
  LEAVE_STATUS_LABELS,
  PAYROLL_STATUS_LABELS,
  STAFF_ATTENDANCE_STATUS_LABELS,
  type EmployeeStatus,
  type LeaveStatus,
  type PayrollStatus,
  type StaffAttendanceStatus,
} from '@school/shared';
import { Badge } from '@school/ui/display';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { EmployeeOptions } from './types';

type Variant = 'success' | 'warning' | 'info' | 'muted' | 'destructive';

const EMPLOYEE_VARIANT: Record<EmployeeStatus, Variant> = { ACTIVE: 'success', SUSPENDED: 'warning', RESIGNED: 'muted', TERMINATED: 'destructive', RETIRED: 'muted' };
export function EmployeeStatusBadge({ status }: { status: EmployeeStatus }) {
  return <Badge variant={EMPLOYEE_VARIANT[status]}>{EMPLOYEE_STATUS_LABELS[status]}</Badge>;
}

const LEAVE_VARIANT: Record<LeaveStatus, Variant> = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'destructive', CANCELLED: 'muted' };
export function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  return <Badge variant={LEAVE_VARIANT[status]}>{LEAVE_STATUS_LABELS[status]}</Badge>;
}

const PAYROLL_VARIANT: Record<PayrollStatus, Variant> = { DRAFT: 'warning', FINALIZED: 'info', PAID: 'success', REVERSED: 'muted' };
export function PayrollStatusBadge({ status }: { status: PayrollStatus }) {
  return <Badge variant={PAYROLL_VARIANT[status]}>{PAYROLL_STATUS_LABELS[status]}</Badge>;
}

const ATTENDANCE_VARIANT: Record<StaffAttendanceStatus, Variant> = { PRESENT: 'success', LATE: 'warning', HALF_DAY: 'info', ABSENT: 'destructive', ON_LEAVE: 'muted' };
export function StaffAttendanceBadge({ status }: { status: StaffAttendanceStatus }) {
  return <Badge variant={ATTENDANCE_VARIANT[status]}>{STAFF_ATTENDANCE_STATUS_LABELS[status]}</Badge>;
}

export function useEmployeeOptions(enabled = true) {
  const { campusId } = useSession();
  return useQuery({ queryKey: ['hr', 'options', campusId], queryFn: () => api.get<EmployeeOptions>('/employees/options'), enabled, staleTime: 60_000 });
}

export const personName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
