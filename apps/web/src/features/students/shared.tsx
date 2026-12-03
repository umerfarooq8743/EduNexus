'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import {
  APPLICATION_STATUS_LABELS,
  ATTENDANCE_STATUS_LABELS,
  ENQUIRY_STATUS_LABELS,
  STUDENT_STATUS_LABELS,
  type ApplicationStatus,
  type AttendanceStatus,
  type EnquiryStatus,
  type StudentStatus,
} from '@school/shared';
import { Badge, Card, CardContent } from '@school/ui/display';
import { NativeSelect } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { AcademicOptions } from './types';

type BadgeVariant = 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive' | 'info' | 'muted' | 'violet' | 'teal';

export const STUDENT_STATUS_VARIANT: Record<StudentStatus, BadgeVariant> = {
  ACTIVE: 'success',
  INACTIVE: 'muted',
  SUSPENDED: 'warning',
  TRANSFERRED_OUT: 'info',
  WITHDRAWN: 'muted',
  GRADUATED: 'violet',
};

export const APPLICATION_STATUS_VARIANT: Record<ApplicationStatus, BadgeVariant> = {
  SUBMITTED: 'info',
  UNDER_REVIEW: 'violet',
  APPROVED: 'teal',
  WAITLISTED: 'warning',
  REJECTED: 'destructive',
  ADMITTED: 'success',
  WITHDRAWN: 'muted',
};

export const ENQUIRY_STATUS_VARIANT: Record<EnquiryStatus, BadgeVariant> = {
  NEW: 'info',
  CONTACTED: 'violet',
  FOLLOW_UP: 'warning',
  CONVERTED: 'success',
  CLOSED: 'muted',
};

export const ATTENDANCE_STATUS_VARIANT: Record<AttendanceStatus, BadgeVariant> = {
  PRESENT: 'success',
  ABSENT: 'destructive',
  LATE: 'warning',
  HALF_DAY: 'info',
  LEAVE: 'violet',
  EXCUSED: 'muted',
};

/** Solid colors for the attendance register toggles (selected state). */
export const ATTENDANCE_TOGGLE_CLASS: Record<AttendanceStatus, string> = {
  PRESENT: 'bg-success text-white border-success',
  ABSENT: 'bg-destructive text-white border-destructive',
  LATE: 'bg-warning text-black border-warning',
  HALF_DAY: 'bg-info text-white border-info',
  LEAVE: 'bg-violet text-white border-violet',
  EXCUSED: 'bg-muted-foreground text-background border-muted-foreground',
};

export function StudentStatusBadge({ status }: { status: StudentStatus }) {
  return (
    <Badge variant={STUDENT_STATUS_VARIANT[status]} dot>
      {STUDENT_STATUS_LABELS[status]}
    </Badge>
  );
}

export function ApplicationStatusBadge({ status }: { status: ApplicationStatus }) {
  return <Badge variant={APPLICATION_STATUS_VARIANT[status]}>{APPLICATION_STATUS_LABELS[status]}</Badge>;
}

export function EnquiryStatusBadge({ status }: { status: EnquiryStatus }) {
  return <Badge variant={ENQUIRY_STATUS_VARIANT[status]}>{ENQUIRY_STATUS_LABELS[status]}</Badge>;
}

export function AttendanceBadge({ status }: { status: AttendanceStatus }) {
  return <Badge variant={ATTENDANCE_STATUS_VARIANT[status]}>{ATTENDANCE_STATUS_LABELS[status]}</Badge>;
}

/** Attendance percentage with a color that flags low attendance. */
export function AttendancePercent({ value, threshold = 75, className }: { value: number | null; threshold?: number; className?: string }) {
  if (value === null) return <span className={cn('text-muted-foreground', className)}>—</span>;
  const tone = value < threshold ? 'text-destructive' : value < threshold + 10 ? 'text-[oklch(0.55_0.13_65)]' : 'text-[oklch(0.5_0.12_155)] dark:text-success';
  return <span className={cn('font-medium tabular-nums', tone, className)}>{value.toFixed(1)}%</span>;
}

/** Academic structure for dropdowns, scoped server-side to what the user may access. */
export function useAcademicOptions(enabled = true) {
  const { campusId, canAny } = useSession();
  return useQuery({
    queryKey: ['academics', 'options', campusId],
    queryFn: () => api.get<AcademicOptions>('/academics/options'),
    enabled: enabled && canAny('academics:view'),
    staleTime: 60_000,
  });
}

export function sectionLabel(s: AcademicOptions['sections'][number], withCampus = false) {
  return `${s.className} – ${s.name}${withCampus ? ` · ${s.campusCode}` : ''}`;
}

/** Section dropdown grouped by class. */
export function SectionSelect({
  options,
  value,
  onChange,
  placeholder = 'Select a section',
  classId,
  campusId,
  showCapacity,
  className,
  id,
  ...rest
}: {
  options: AcademicOptions | undefined;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  classId?: string;
  campusId?: string;
  showCapacity?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const sections = (options?.sections ?? []).filter(
    (s) => (!classId || s.classId === classId) && (!campusId || s.campusId === campusId),
  );
  const multiCampus = new Set(sections.map((s) => s.campusId)).size > 1;
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} className={className} {...rest}>
      <option value="">{placeholder}</option>
      {sections.map((s) => (
        <option key={s.id} value={s.id}>
          {sectionLabel(s, multiCampus)}
          {showCapacity ? ` (${s.enrolled}/${s.capacity})` : ''}
        </option>
      ))}
    </NativeSelect>
  );
}

export function StatCard({
  label,
  value,
  icon: Icon,
  hint,
  tone = 'primary',
}: {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  hint?: ReactNode;
  tone?: 'primary' | 'violet' | 'teal' | 'info' | 'warning' | 'destructive';
}) {
  const tones = {
    primary: 'from-primary/15 to-primary/5 text-primary',
    violet: 'from-violet/15 to-violet/5 text-violet',
    teal: 'from-teal/20 to-teal/5 text-[oklch(0.5_0.1_182)] dark:text-teal',
    info: 'from-info/15 to-info/5 text-info',
    warning: 'from-warning/25 to-warning/5 text-[oklch(0.55_0.13_65)]',
    destructive: 'from-destructive/15 to-destructive/5 text-destructive',
  };
  return (
    <Card className="relative overflow-hidden transition-shadow hover:shadow-md">
      <CardContent className="flex items-start justify-between gap-4 p-5">
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        <div className={`flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${tones[tone]}`}>
          <Icon className="size-5" />
        </div>
      </CardContent>
    </Card>
  );
}

/** Label/value pair for detail views. */
export function DetailItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm">{children ?? '—'}</dd>
    </div>
  );
}

export function formatAddress(a: { line1?: string | null; line2?: string | null; city?: string | null; country?: string | null } | null | undefined) {
  if (!a) return null;
  const parts = [a.line1, a.line2, a.city, a.country].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

export function fullName(p: { firstName: string; lastName: string }) {
  return `${p.firstName} ${p.lastName}`;
}

/** Local calendar date (YYYY-MM-DD) for date inputs. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
