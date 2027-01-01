'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarOff, ChevronLeft, ChevronRight, Clock, Lock, Save, Users } from 'lucide-react';
import { toast } from 'sonner';
import { ATTENDANCE_STATUSES, ATTENDANCE_STATUS_CODES, ATTENDANCE_STATUS_LABELS, type AttendanceStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Input, Label } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { EmptyState } from '@/components/page-header';
import { CorrectionRequestDialog } from './correction-dialog';
import { ATTENDANCE_TOGGLE_CLASS, AttendanceBadge, localToday, SectionSelect, shiftDate, useAcademicOptions } from './shared';
import type { MyLessons, PeriodLesson, PeriodPlan, PeriodRegister, PeriodReport, RegisterStudent } from './types';

type Draft = Record<string, AttendanceStatus>;

const lessonLabel = (lesson: PeriodLesson | null) =>
  lesson ? `${lesson.subject.name}${lesson.teacher ? ` · ${lesson.teacher.firstName} ${lesson.teacher.lastName}` : ''}` : 'No lesson timetabled';

/** The signed-in teacher's lessons on the date, as shortcuts. */
function MyLessonsStrip({ date, onOpen }: { date: string; onOpen: (sectionId: string, periodId: string) => void }) {
  const query = useQuery({ queryKey: ['attendance', 'my-lessons', date], queryFn: () => api.get<MyLessons>('/attendance/my-lessons', { date }) });
  if (!query.data?.lessons.length) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">My lessons on {formatDate(date)}</CardTitle>
        <CardDescription>From the published timetable.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {query.data.lessons.map((l) => (
          <Button key={`${l.sectionId}:${l.periodId}`} variant="outline" size="sm" onClick={() => onOpen(l.sectionId, l.periodId)}>
            {l.period.name} · {l.className} – {l.sectionName} · {l.subject.name}
            {l.marked > 0 ? <Badge variant="success">Marked</Badge> : <Badge variant="warning">Not marked</Badge>}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}

function PeriodRegisterCard({ sectionId, periodId, date }: { sectionId: string; periodId: string; date: string }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>({});
  const [correctionFor, setCorrectionFor] = useState<RegisterStudent | null>(null);
  const register = useQuery({
    queryKey: ['attendance', 'period-register', sectionId, periodId, date],
    queryFn: () => api.get<PeriodRegister>(`/attendance/sections/${sectionId}/periods/${periodId}`, { date }),
  });
  const data = register.data;
  // Start from what is saved; unmarked students start from their daily mark, else Present.
  useEffect(() => {
    if (!data) return;
    setDraft(Object.fromEntries(data.students.map((s) => [s.id, s.attendance?.status ?? (s.daily === 'ABSENT' || s.daily === 'LEAVE' ? s.daily : 'PRESENT')])));
  }, [data]);
  const changed = useMemo(() => (data ? data.students.filter((s) => !s.attendance || s.attendance.status !== draft[s.id]).length : 0), [data, draft]);
  const save = useMutation({
    mutationFn: () =>
      api.put<{ created: number; updated: number }>(`/attendance/sections/${sectionId}/periods/${periodId}`, {
        date,
        records: data!.students.map((s) => ({ studentId: s.id, status: draft[s.id] ?? 'PRESENT', remarks: s.attendance?.remarks ?? null })),
      }),
    onSuccess: async (r) => {
      toast.success('Period attendance saved', { description: `${r.created} new · ${r.updated} updated` });
      await queryClient.invalidateQueries({ queryKey: ['attendance'] });
    },
    onError: (e) => toast.error(e.message),
  });

  if (register.isLoading) return <Skeleton className="h-72" />;
  if (register.error) return <Alert variant="destructive">{register.error.message}</Alert>;
  if (!data) return null;
  const locked = data.isMarked && !data.canEdit;
  const blocked = !!data.holiday || data.isFuture || !data.canMark;
  const editable = !locked && !blocked;
  return (
    <>
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              {data.period.name} · {data.period.startTime}–{data.period.endTime}
            </CardTitle>
            <CardDescription>
              {data.section.schoolClass.name} – {data.section.name} · {lessonLabel(data.lesson)} · {formatDate(data.date)}
            </CardDescription>
          </div>
          <Badge variant={data.isMarked ? 'success' : 'warning'}>{data.isMarked ? `${data.summary.marked} of ${data.summary.enrolled} recorded` : 'Not marked'}</Badge>
        </CardHeader>
        <CardContent className="space-y-3 p-0">
          {data.blockedReason && (
            <Alert className="mx-4">
              <Lock className="size-4" /> {data.blockedReason}
            </Alert>
          )}
          {locked && (
            <Alert className="mx-4">
              <AlertTriangle className="size-4" /> This period is already saved for {formatDate(data.date)}. Use <strong>Request correction</strong> on a student to change it.
            </Alert>
          )}
          {data.students.length === 0 ? (
            <EmptyState icon={Users} title="No students on this date" description="No one was enrolled in this section on the selected date." />
          ) : (
            <ul className="divide-y">
              {data.students.map((s) => {
                const value = draft[s.id] ?? 'PRESENT';
                const pending = s.attendance?.corrections.length ?? 0;
                return (
                  <li key={s.id} className="flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="w-7 text-right text-xs tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</span>
                      <div className="min-w-0">
                        <Link href={`/students/${s.id}`} className="truncate font-medium hover:underline">
                          {s.firstName} {s.lastName}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">
                          {s.admissionNumber} · Daily: {s.daily ? ATTENDANCE_STATUS_LABELS[s.daily] : 'not marked'}
                          {s.attendance && ` · marked by ${s.attendance.markedBy.firstName} ${formatRelative(s.attendance.markedAt)}`}
                        </p>
                      </div>
                      {pending > 0 && <Badge variant="warning">Correction pending</Badge>}
                    </div>
                    {editable ? (
                      <div role="radiogroup" aria-label={`Attendance for ${s.firstName} ${s.lastName}`} className="flex flex-wrap gap-1 pl-10 lg:pl-0">
                        {ATTENDANCE_STATUSES.map((status) => (
                          <button
                            key={status}
                            type="button"
                            role="radio"
                            aria-checked={value === status}
                            title={ATTENDANCE_STATUS_LABELS[status]}
                            onClick={() => setDraft((d) => ({ ...d, [s.id]: status }))}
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
                    ) : (
                      <div className="flex items-center gap-2 pl-10 lg:pl-0">
                        {s.attendance ? <AttendanceBadge status={s.attendance.status} /> : <Badge variant="outline">Not marked</Badge>}
                        {locked && data.canMark && s.attendance && pending === 0 && (
                          <Button size="sm" variant="ghost" onClick={() => setCorrectionFor(s)}>
                            Request correction
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      {editable && data.students.length > 0 && (
        <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
          <p className="text-sm text-muted-foreground">{data.isMarked ? `${changed} changed` : 'Students start from their daily mark.'}</p>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={data.isMarked && changed === 0}>
            <Save /> {data.isMarked ? 'Save changes' : 'Save period attendance'}
          </Button>
        </div>
      )}
      <CorrectionRequestDialog student={correctionFor} onOpenChange={(o) => !o && setCorrectionFor(null)} />
    </>
  );
}

function PeriodReportCard({ sectionId, date }: { sectionId: string; date: string }) {
  const report = useQuery({
    queryKey: ['attendance', 'period-report', sectionId, date],
    queryFn: () => api.get<PeriodReport>(`/attendance/sections/${sectionId}/period-report`, { date }),
  });
  const data = report.data;
  if (report.isLoading) return <Skeleton className="h-48" />;
  if (report.error) return <Alert variant="destructive">{report.error.message}</Alert>;
  if (!data || data.summary.periodsMarked === 0) return null;
  const periods = data.periods.filter((p) => p.marked > 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Period attendance report</CardTitle>
        <CardDescription>
          {data.summary.studentsWhoMissed} of {data.summary.enrolled} students missed a lesson · {data.summary.missedWhilePresent} were present for the day but missed a lesson. Daily attendance
          remains the figure used in attendance reports.
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Student</TableHead>
              <TableHead>Daily</TableHead>
              {periods.map((p) => (
                <TableHead key={p.id} className="text-center" title={lessonLabel(p.lesson)}>
                  {p.name}
                  {p.lesson && <span className="block text-xs font-normal text-muted-foreground">{p.lesson.subject.code}</span>}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.students.map((s) => (
              <TableRow key={s.id} className={cn(s.missedWhilePresent && 'bg-warning/10')}>
                <TableCell>
                  <span className="font-medium">
                    {s.firstName} {s.lastName}
                  </span>
                  <span className="block text-xs text-muted-foreground">{s.admissionNumber}</span>
                </TableCell>
                <TableCell>{s.daily ? <AttendanceBadge status={s.daily} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                {periods.map((p) => {
                  const st = s.statuses[p.id];
                  return (
                    <TableCell key={p.id} className="text-center">
                      {st ? (
                        <span title={ATTENDANCE_STATUS_LABELS[st]} className={cn('inline-flex h-6 min-w-8 items-center justify-center rounded border px-1 text-xs font-semibold', ATTENDANCE_TOGGLE_CLASS[st])}>
                          {ATTENDANCE_STATUS_CODES[st]}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** "By period" mode: one register per timetabled lesson, beside the daily register. */
export function PeriodAttendance({ initialSection }: { initialSection: string }) {
  const { can } = useSession();
  const options = useAcademicOptions();
  const [sectionId, setSectionId] = useState(initialSection);
  const [date, setDate] = useState(localToday());
  const [periodId, setPeriodId] = useState('');
  useEffect(() => {
    if (!sectionId && options.data?.sections.length === 1) setSectionId(options.data.sections[0]!.id);
  }, [options.data, sectionId]);
  const plan = useQuery({
    queryKey: ['attendance', 'period-plan', sectionId, date],
    queryFn: () => api.get<PeriodPlan>(`/attendance/sections/${sectionId}/periods`, { date }),
    enabled: !!sectionId,
  });
  const data = plan.data;
  const selected = data?.periods.find((p) => p.id === periodId);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 md:flex-row md:items-end">
          <div className="grid flex-1 gap-1.5">
            <Label htmlFor="pa-section">Section</Label>
            <SectionSelect
              id="pa-section"
              options={options.data}
              value={sectionId}
              onChange={(v) => {
                setSectionId(v);
                setPeriodId('');
              }}
              placeholder={options.isLoading ? 'Loading…' : 'Choose a section'}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pa-date">Date</Label>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => setDate((d) => shiftDate(d, -1))}>
                <ChevronLeft />
              </Button>
              <Input id="pa-date" type="date" value={date} max={localToday()} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
              <Button variant="outline" size="icon" aria-label="Next day" disabled={date >= localToday()} onClick={() => setDate((d) => shiftDate(d, 1))}>
                <ChevronRight />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {can('student_attendance:create') && (
        <MyLessonsStrip
          date={date}
          onOpen={(s, p) => {
            setSectionId(s);
            setPeriodId(p);
          }}
        />
      )}

      {!sectionId && <EmptyState icon={Clock} title="Choose a section" description="Select a section and date to see its periods." />}
      {plan.isLoading && <Skeleton className="h-40" />}
      {plan.error && <Alert variant="destructive">{plan.error.message}</Alert>}
      {data && (
        <>
          {data.holiday && (
            <Alert>
              <CalendarOff className="size-4" /> {formatDate(data.date)} is a holiday: <strong>{data.holiday.name}</strong>. Attendance cannot be marked.
            </Alert>
          )}
          {!data.timetable && <Alert>No published timetable covers this date, so lessons are not shown. Teachers of the section can mark any of its periods.</Alert>}
          {data.periods.length === 0 ? (
            <EmptyState icon={Clock} title="No lesson periods" description="The section's shift has no active lesson periods. Set them up under Timetable." />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {data.periods.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriodId(p.id)}
                  aria-pressed={p.id === periodId}
                  className={cn('rounded-lg border p-3 text-left transition-colors hover:bg-muted', p.id === periodId && 'border-primary ring-2 ring-primary/30')}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{p.name}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {p.startTime}–{p.endTime}
                    </span>
                  </div>
                  <p className="truncate text-sm text-muted-foreground">{lessonLabel(p.lesson)}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {p.marked > 0 ? <Badge variant="success">{p.marked} marked</Badge> : <Badge variant="outline">Not marked</Badge>}
                    {!p.canMark && <Badge variant="secondary">View only</Badge>}
                  </div>
                </button>
              ))}
            </div>
          )}
          {selected && <PeriodRegisterCard key={`${sectionId}:${selected.id}:${date}`} sectionId={sectionId} periodId={selected.id} date={date} />}
          <PeriodReportCard sectionId={sectionId} date={date} />
        </>
      )}
    </div>
  );
}
