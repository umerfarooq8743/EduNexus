'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarCheck,
  CalendarOff,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Inbox,
  Save,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_CODES,
  ATTENDANCE_STATUS_LABELS,
  CORRECTION_STATUSES,
  CORRECTION_STATUS_LABELS,
  type AttendanceStatus,
} from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
  Avatar,
  AvatarFallback,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { cn, initials } from '@school/ui/lib/utils';
import { api, type Paginated } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/page-header';
import {
  ATTENDANCE_TOGGLE_CLASS,
  AttendanceBadge,
  AttendancePercent,
  localToday,
  SectionSelect,
  shiftDate,
  StatCard,
  useAcademicOptions,
} from '@/features/students/shared';
import type { AttendanceOverview, AttendanceRegister, CorrectionRow, DefaulterRow, RegisterStudent } from '@/features/students/types';

type Draft = Record<string, { status: AttendanceStatus; remarks: string | null }>;

function CorrectionRequestDialog({
  student,
  onOpenChange,
}: {
  student: RegisterStudent | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AttendanceStatus>('PRESENT');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (student?.attendance) {
      setStatus(student.attendance.status === 'PRESENT' ? 'LEAVE' : 'PRESENT');
      setReason('');
    }
  }, [student]);
  const submit = useMutation({
    mutationFn: () => api.post('/attendance/corrections', { attendanceId: student!.attendance!.id, requestedStatus: status, reason }),
    onSuccess: async () => {
      toast.success('Correction requested', { description: 'An approver will review it.' });
      await queryClient.invalidateQueries({ queryKey: ['attendance'] });
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={student !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Request a correction</DialogTitle>
          <DialogDescription>
            {student?.firstName} {student?.lastName} is marked{' '}
            {student?.attendance ? ATTENDANCE_STATUS_LABELS[student.attendance.status].toLowerCase() : ''}. Past attendance changes need approval.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="cr-status">Correct status</Label>
            <NativeSelect id="cr-status" value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus)}>
              {ATTENDANCE_STATUSES.filter((s) => s !== student?.attendance?.status).map((s) => (
                <option key={s} value={s}>
                  {ATTENDANCE_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cr-reason">Reason</Label>
            <Textarea id="cr-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Guardian submitted a leave note" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => submit.mutate()} loading={submit.isPending} disabled={reason.trim().length === 0}>
            Submit request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MarkAttendance({ initialSection }: { initialSection: string }) {
  const { can } = useSession();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const [sectionId, setSectionId] = useState(initialSection);
  const [date, setDate] = useState(localToday());
  const [draft, setDraft] = useState<Draft>({});
  const [correctionFor, setCorrectionFor] = useState<RegisterStudent | null>(null);

  useEffect(() => {
    if (!sectionId && options.data?.sections.length === 1) setSectionId(options.data.sections[0]!.id);
  }, [options.data, sectionId]);

  const register = useQuery({
    queryKey: ['attendance', 'register', sectionId, date],
    queryFn: () => api.get<AttendanceRegister>(`/attendance/sections/${sectionId}`, { date }),
    enabled: !!sectionId,
  });

  // Start each register from what is saved; unmarked students default to Present.
  useEffect(() => {
    if (!register.data) return;
    const next: Draft = {};
    for (const s of register.data.students) {
      next[s.id] = { status: s.attendance?.status ?? 'PRESENT', remarks: s.attendance?.remarks ?? null };
    }
    setDraft(next);
  }, [register.data]);

  const data = register.data;
  const changed = useMemo(
    () => (data ? data.students.filter((s) => !s.attendance || s.attendance.status !== draft[s.id]?.status || (s.attendance.remarks ?? null) !== (draft[s.id]?.remarks ?? null)) : []),
    [data, draft],
  );
  const counts = useMemo(() => {
    const c: Partial<Record<AttendanceStatus, number>> = {};
    for (const v of Object.values(draft)) c[v.status] = (c[v.status] ?? 0) + 1;
    return c;
  }, [draft]);

  const save = useMutation({
    mutationFn: () =>
      api.put<{ created: number; updated: number }>(`/attendance/sections/${sectionId}`, {
        date,
        records: data!.students.map((s) => ({ studentId: s.id, status: draft[s.id]!.status, remarks: draft[s.id]!.remarks })),
      }),
    onSuccess: async (r) => {
      toast.success('Attendance saved', { description: `${r.created} new · ${r.updated} updated` });
      await queryClient.invalidateQueries({ queryKey: ['attendance'] });
    },
    onError: (e) => toast.error(e.message),
  });

  const locked = !!data && data.isMarked && !data.canEdit;
  const blocked = !!data && (!!data.holiday || data.isFuture);
  const canMark = can('student_attendance:create');
  const setAll = (status: AttendanceStatus) => setDraft((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, { ...v, status }])));

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 md:flex-row md:items-end">
          <div className="grid flex-1 gap-1.5">
            <Label htmlFor="att-section">Section</Label>
            <SectionSelect id="att-section" options={options.data} value={sectionId} onChange={setSectionId} placeholder={options.isLoading ? 'Loading…' : 'Choose a section'} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="att-date">Date</Label>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => setDate((d) => shiftDate(d, -1))}>
                <ChevronLeft />
              </Button>
              <Input id="att-date" type="date" value={date} max={localToday()} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
              <Button variant="outline" size="icon" aria-label="Next day" disabled={date >= localToday()} onClick={() => setDate((d) => shiftDate(d, 1))}>
                <ChevronRight />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {options.data && options.data.sections.length === 0 && (
        <EmptyState icon={Users} title="No sections assigned" description="You are not assigned to any section yet. Ask your campus administrator to add a teaching assignment." />
      )}
      {!sectionId && options.data && options.data.sections.length > 0 && <EmptyState icon={ClipboardCheck} title="Choose a section" description="Select a section and date to open its register." />}
      {register.isLoading && <Skeleton className="h-96" />}
      {register.error && <Alert variant="destructive">{register.error.message}</Alert>}

      {data && (
        <>
          {data.holiday && (
            <Alert>
              <CalendarOff className="size-4" /> {formatDate(data.date)} is a holiday: <strong>{data.holiday.name}</strong>. Attendance cannot be marked.
            </Alert>
          )}
          {!data.holiday && !data.isWorkingDay && <Alert>This is not a working day for the section&apos;s shift. You can still record attendance if school was open.</Alert>}
          {locked && (
            <Alert>
              <AlertTriangle className="size-4" /> Attendance for {formatDate(data.date)} is already saved. Use <strong>Request correction</strong> on a student to change it.
            </Alert>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Enrolled" value={data.summary.enrolled} icon={Users} />
            <StatCard label="Present" value={(counts.PRESENT ?? 0) + (counts.LATE ?? 0)} icon={UserCheck} tone="teal" hint={`${counts.LATE ?? 0} late`} />
            <StatCard label="Absent" value={counts.ABSENT ?? 0} icon={UserX} tone="destructive" hint={`${counts.LEAVE ?? 0} on leave`} />
            <StatCard
              label="Status"
              value={data.isMarked ? 'Saved' : 'Not marked'}
              icon={data.isMarked ? Check : CalendarCheck}
              tone={data.isMarked ? 'teal' : 'warning'}
              hint={data.isMarked ? `${data.summary.marked} of ${data.summary.enrolled} recorded` : 'Unmarked students default to present'}
            />
          </div>

          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle>
                  {data.section.schoolClass.name} – {data.section.name}
                </CardTitle>
                <CardDescription>
                  {formatDate(data.date)} · {data.section.campus.name}
                </CardDescription>
              </div>
              {canMark && !locked && !blocked && data.students.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setAll('PRESENT')}>
                    All present
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setAll('ABSENT')}>
                    All absent
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {data.students.length === 0 ? (
                <EmptyState icon={Users} title="No students on this date" description="No one was enrolled in this section on the selected date." />
              ) : (
                <ul className="divide-y">
                  {data.students.map((s) => {
                    const value = draft[s.id]?.status ?? 'PRESENT';
                    const pending = s.attendance?.corrections.length ?? 0;
                    return (
                      <li key={s.id} className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="w-7 text-right text-xs tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</span>
                          <Avatar className="size-8">
                            <AvatarFallback className="text-xs">{initials(s.firstName, s.lastName)}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <Link href={`/students/${s.id}`} className="truncate font-medium hover:underline">
                              {s.firstName} {s.lastName}
                            </Link>
                            <p className="truncate text-xs text-muted-foreground">
                              {s.admissionNumber}
                              {s.attendance && ` · marked by ${s.attendance.markedBy.firstName} ${formatRelative(s.attendance.markedAt)}`}
                            </p>
                          </div>
                          {pending > 0 && <Badge variant="warning">Correction pending</Badge>}
                        </div>
                        {locked || blocked || !canMark ? (
                          <div className="flex items-center gap-2 pl-10 lg:pl-0">
                            {s.attendance ? <AttendanceBadge status={s.attendance.status} /> : <Badge variant="outline">Not marked</Badge>}
                            {locked && s.attendance && pending === 0 && canMark && (
                              <Button size="sm" variant="ghost" onClick={() => setCorrectionFor(s)}>
                                Request correction
                              </Button>
                            )}
                          </div>
                        ) : (
                          <div role="radiogroup" aria-label={`Attendance for ${s.firstName} ${s.lastName}`} className="flex flex-wrap gap-1 pl-10 lg:pl-0">
                            {ATTENDANCE_STATUSES.map((status) => (
                              <button
                                key={status}
                                type="button"
                                role="radio"
                                aria-checked={value === status}
                                title={ATTENDANCE_STATUS_LABELS[status]}
                                onClick={() => setDraft((d) => ({ ...d, [s.id]: { remarks: d[s.id]?.remarks ?? null, status } }))}
                                className={cn(
                                  'h-8 min-w-10 rounded-md border px-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                  value === status ? ATTENDANCE_TOGGLE_CLASS[status] : 'bg-background text-muted-foreground hover:bg-muted',
                                )}
                              >
                                <span aria-hidden>{ATTENDANCE_STATUS_CODES[status]}</span>
                                <span className="sr-only">{ATTENDANCE_STATUS_LABELS[status]}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {canMark && !locked && !blocked && data.students.length > 0 && (
            <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
              <p className="text-sm text-muted-foreground">
                {ATTENDANCE_STATUSES.filter((s) => counts[s]).map((s) => `${counts[s]} ${ATTENDANCE_STATUS_LABELS[s].toLowerCase()}`).join(' · ')}
                {data.isMarked && ` · ${changed.length} changed`}
              </p>
              <Button onClick={() => save.mutate()} loading={save.isPending} disabled={data.isMarked && changed.length === 0}>
                <Save /> {data.isMarked ? 'Save changes' : 'Save attendance'}
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Codes: {ATTENDANCE_STATUSES.map((s) => `${ATTENDANCE_STATUS_CODES[s]} = ${ATTENDANCE_STATUS_LABELS[s]}`).join(', ')}.
          </p>
        </>
      )}
      <CorrectionRequestDialog student={correctionFor} onOpenChange={(o) => !o && setCorrectionFor(null)} />
    </div>
  );
}

function Overview({ onOpen }: { onOpen: (sectionId: string) => void }) {
  const { campusId } = useSession();
  const [date, setDate] = useState(localToday());
  const overview = useQuery({
    queryKey: ['attendance', 'overview', campusId, date],
    queryFn: () => api.get<AttendanceOverview>('/attendance/overview', { date }),
  });
  const data = overview.data;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Label htmlFor="ov-date">Date</Label>
        <Input id="ov-date" type="date" value={date} max={localToday()} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
      </div>
      {overview.isLoading && <Skeleton className="h-64" />}
      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Attendance" value={<AttendancePercent value={data.totals.percentage} />} icon={CalendarCheck} tone="teal" hint={`${data.totals.total} students recorded`} />
            <StatCard label="Absent" value={data.totals.counts.ABSENT ?? 0} icon={UserX} tone="destructive" />
            <StatCard label="Sections marked" value={data.markedSections} icon={Check} tone="info" />
            <StatCard label="Pending sections" value={data.pendingSections} icon={AlertTriangle} tone="warning" />
          </div>
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Section</TableHead>
                    <TableHead className="hidden md:table-cell">Campus</TableHead>
                    <TableHead className="text-right">Enrolled</TableHead>
                    <TableHead className="text-right">Present</TableHead>
                    <TableHead className="text-right">Absent</TableHead>
                    <TableHead className="text-right">Attendance</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.sections.map((s) => (
                    <TableRow key={s.sectionId}>
                      <TableCell className="font-medium">
                        {s.className} – {s.sectionName}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{s.campusName}</TableCell>
                      <TableCell className="text-right tabular-nums">{s.enrolled}</TableCell>
                      <TableCell className="text-right tabular-nums">{(s.counts.PRESENT ?? 0) + (s.counts.LATE ?? 0)}</TableCell>
                      <TableCell className="text-right tabular-nums">{s.counts.ABSENT ?? 0}</TableCell>
                      <TableCell className="text-right">{s.marked ? <AttendancePercent value={s.percentage} /> : <Badge variant="warning">Not marked</Badge>}</TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="ghost" onClick={() => onOpen(s.sectionId)}>
                          Open
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Defaulters() {
  const { campusId } = useSession();
  const [to, setTo] = useState(localToday());
  const [from, setFrom] = useState(shiftDate(localToday(), -30));
  const [threshold, setThreshold] = useState('');
  const query = useQuery({
    queryKey: ['attendance', 'defaulters', campusId, from, to, threshold],
    queryFn: () => api.get<{ threshold: number; items: DefaulterRow[] }>('/attendance/defaulters', { from, to, threshold: threshold || undefined }),
  });
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div className="grid gap-1.5">
            <Label htmlFor="df-from">From</Label>
            <Input id="df-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-40" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="df-to">To</Label>
            <Input id="df-to" type="date" value={to} min={from} max={localToday()} onChange={(e) => e.target.value && setTo(e.target.value)} className="w-40" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="df-th">Below (%)</Label>
            <Input id="df-th" type="number" min={0} max={100} placeholder={String(query.data?.threshold ?? 75)} value={threshold} onChange={(e) => setThreshold(e.target.value)} className="w-28" />
          </div>
        </CardContent>
      </Card>
      {query.isLoading && <Skeleton className="h-64" />}
      {query.error && <Alert variant="destructive">{query.error.message}</Alert>}
      {query.data && query.data.items.length === 0 && (
        <EmptyState icon={UserCheck} title="No low attendance" description={`Every student is at or above ${query.data.threshold}% for this period.`} />
      )}
      {query.data && query.data.items.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{query.data.items.length} students below {query.data.threshold}%</CardTitle>
            <CardDescription>Lowest attendance first. Use this list to follow up with guardians.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead className="hidden md:table-cell">Guardian</TableHead>
                  <TableHead className="text-right">Absent</TableHead>
                  <TableHead className="text-right">Attendance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.data.items.map((d) => (
                  <TableRow key={d.studentId}>
                    <TableCell>
                      <Link href={`/students/${d.studentId}`} className="font-medium hover:underline">
                        {d.student.firstName} {d.student.lastName}
                      </Link>
                      <p className="text-xs text-muted-foreground">{d.student.admissionNumber}</p>
                    </TableCell>
                    <TableCell>{d.className ? `${d.className} – ${d.sectionName}` : '—'}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {d.guardian ? (
                        <>
                          <p>
                            {d.guardian.firstName} {d.guardian.lastName}
                          </p>
                          <a href={`tel:${d.guardian.phone}`} className="text-xs text-primary hover:underline">
                            {d.guardian.phone}
                          </a>
                        </>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {d.counts.ABSENT ?? 0} / {d.total}
                    </TableCell>
                    <TableCell className="text-right">
                      <AttendancePercent value={d.percentage} threshold={query.data.threshold} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Corrections() {
  const { user, campusId, canAny } = useSession();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('PENDING');
  const query = useQuery({
    queryKey: ['attendance', 'corrections', campusId, status],
    queryFn: () => api.get<Paginated<CorrectionRow>>('/attendance/corrections', { status: status || undefined, pageSize: 100 }),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api.post(`/attendance/corrections/${v.id}/decision`, { approve: v.approve }),
    onSuccess: async (_, v) => {
      toast.success(v.approve ? 'Correction approved' : 'Correction rejected');
      await queryClient.invalidateQueries({ queryKey: ['attendance'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const canDecide = canAny('student_attendance:approve') || canAny('student_attendance:reject');
  return (
    <div className="space-y-4">
      <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-48">
        <option value="">All requests</option>
        {CORRECTION_STATUSES.map((s) => (
          <option key={s} value={s}>
            {CORRECTION_STATUS_LABELS[s]}
          </option>
        ))}
      </NativeSelect>
      {query.isLoading && <Skeleton className="h-48" />}
      {query.data && query.data.items.length === 0 && <EmptyState icon={Inbox} title="No correction requests" />}
      <div className="grid gap-3">
        {query.data?.items.map((c) => (
          <Card key={c.id}>
            <CardContent className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1">
                <p className="font-medium">
                  <Link href={`/students/${c.attendance.student.id}`} className="hover:underline">
                    {c.attendance.student.firstName} {c.attendance.student.lastName}
                  </Link>{' '}
                  <span className="text-sm font-normal text-muted-foreground">
                    · {c.attendance.section.schoolClass.name} – {c.attendance.section.name} · {formatDate(c.attendance.date)}
                  </span>
                </p>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <AttendanceBadge status={c.currentStatus} />
                  <span aria-hidden>→</span>
                  <AttendanceBadge status={c.requestedStatus} />
                  <span className="text-muted-foreground">
                    requested by {c.requestedBy.firstName} {c.requestedBy.lastName} {formatRelative(c.createdAt)}
                  </span>
                </div>
                <p className="text-sm">{c.reason}</p>
                {c.reviewedBy && (
                  <p className="text-xs text-muted-foreground">
                    {CORRECTION_STATUS_LABELS[c.status]} by {c.reviewedBy.firstName} {c.reviewedBy.lastName}
                    {c.reviewNote ? ` — ${c.reviewNote}` : ''}
                  </p>
                )}
              </div>
              {c.status === 'PENDING' ? (
                canDecide && c.requestedById !== user.id ? (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => decide.mutate({ id: c.id, approve: false })} disabled={decide.isPending}>
                      Reject
                    </Button>
                    <Button size="sm" onClick={() => decide.mutate({ id: c.id, approve: true })} disabled={decide.isPending}>
                      Approve
                    </Button>
                  </div>
                ) : (
                  <Badge variant="warning">Awaiting review</Badge>
                )
              ) : (
                <Badge variant={c.status === 'APPROVED' ? 'success' : 'destructive'}>{CORRECTION_STATUS_LABELS[c.status]}</Badge>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function AttendancePageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab') ?? 'mark';
  const [section, setSection] = useState(params.get('section') ?? '');
  const setTab = (t: string, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams({ tab: t, ...extra });
    router.replace(`/attendance?${next.toString()}`);
  };
  return (
    <>
      <PageHeader title="Attendance" description="Daily registers, today's overview across sections, low-attendance follow-ups and correction approvals." />
      <Tabs value={tab} onValueChange={(t) => setTab(t)}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="mark">Mark attendance</TabsTrigger>
          <TabsTrigger value="overview">Daily overview</TabsTrigger>
          <TabsTrigger value="defaulters">Low attendance</TabsTrigger>
          <TabsTrigger value="corrections">Corrections</TabsTrigger>
        </TabsList>
        <TabsContent value="mark">
          <MarkAttendance key={section} initialSection={section} />
        </TabsContent>
        <TabsContent value="overview">
          <Overview
            onOpen={(id) => {
              setSection(id);
              setTab('mark', { section: id });
            }}
          />
        </TabsContent>
        <TabsContent value="defaulters">
          <Defaulters />
        </TabsContent>
        <TabsContent value="corrections">
          <Corrections />
        </TabsContent>
      </Tabs>
    </>
  );
}

export default function AttendancePage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <AttendancePageInner />
    </Suspense>
  );
}
