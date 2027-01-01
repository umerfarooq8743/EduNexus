'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCog } from 'lucide-react';
import { toast } from 'sonner';
import {
  TEACHER_PERIOD_PREFERENCE_HINTS,
  TEACHER_PERIOD_PREFERENCE_LABELS,
  TEACHER_PERIOD_PREFERENCES,
  WEEKDAY_LABELS,
  type PeriodKind,
  type TeacherPeriodPreference,
  type Weekday,
} from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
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
} from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useAcademicOptions } from '@/features/students/shared';

interface Mark {
  periodId: string;
  weekday: Weekday;
  preference: TeacherPeriodPreference;
}
interface Rule {
  maxPeriodsPerDay: number | null;
  maxPeriodsPerWeek: number | null;
  note: string | null;
  updatedAt: string;
  slots: Mark[];
}
interface Shift {
  id: string;
  name: string;
  workingDays: Weekday[];
  periods: { id: string; name: string; kind: PeriodKind; startTime: string; endTime: string }[];
}
interface Availability {
  shifts: Shift[];
  teachers: { teacher: { id: string; name: string }; lessons: number; rule: Rule | null }[];
}
interface DoubleRow {
  id: string;
  periodsPerWeek: number;
  doublePeriods: number;
  schoolClass: { id: string; name: string };
  subject: { id: string; name: string; code: string };
}

const MARK_STYLE: Record<TeacherPeriodPreference, string> = {
  UNAVAILABLE: 'border-destructive/40 bg-destructive/10 text-destructive',
  AVOID: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  PREFERRED: 'border-success/40 bg-success/10 text-success',
};
const keyOf = (periodId: string, weekday: Weekday) => `${periodId}:${weekday}`;

function ruleSummary(rule: Rule | null): string {
  if (!rule) return 'Available every period';
  const count = (p: TeacherPeriodPreference) => rule.slots.filter((s) => s.preference === p).length;
  const parts = [
    count('UNAVAILABLE') && `${count('UNAVAILABLE')} unavailable`,
    count('AVOID') && `${count('AVOID')} avoided`,
    count('PREFERRED') && `${count('PREFERRED')} preferred`,
    rule.maxPeriodsPerDay && `at most ${rule.maxPeriodsPerDay} a day`,
    rule.maxPeriodsPerWeek && `at most ${rule.maxPeriodsPerWeek} a week`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Note only';
}

function AvailabilityDialog({
  campusId,
  shifts,
  row,
  onClose,
}: {
  campusId: string;
  shifts: Shift[];
  row: Availability['teachers'][number] | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [marks, setMarks] = useState<Map<string, Mark>>(new Map());
  const [brush, setBrush] = useState<TeacherPeriodPreference | 'CLEAR'>('UNAVAILABLE');
  const [perDay, setPerDay] = useState('');
  const [perWeek, setPerWeek] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    const r = row?.rule;
    setMarks(new Map((r?.slots ?? []).map((s) => [keyOf(s.periodId, s.weekday), s])));
    setPerDay(r?.maxPeriodsPerDay ? String(r.maxPeriodsPerDay) : '');
    setPerWeek(r?.maxPeriodsPerWeek ? String(r.maxPeriodsPerWeek) : '');
    setNote(r?.note ?? '');
    setBrush('UNAVAILABLE');
  }, [row]);

  const save = useMutation({
    mutationFn: (body: object) => api.put<{ rule: Rule | null }>(`/timetables/setup/availability/${row!.teacher.id}`, body),
    onSuccess: (res) => {
      toast.success(res.rule ? `Availability of ${row!.teacher.name} saved` : `${row!.teacher.name} is available every period again`);
      void queryClient.invalidateQueries({ queryKey: ['timetable'] });
      onClose();
    },
    onError: (e) => toast.error(errorText(e, 'The availability could not be saved.')),
  });

  const paint = (periodId: string, weekday: Weekday) => {
    const k = keyOf(periodId, weekday);
    setMarks((prev) => {
      const next = new Map(prev);
      if (brush === 'CLEAR' || prev.get(k)?.preference === brush) next.delete(k);
      else next.set(k, { periodId, weekday, preference: brush });
      return next;
    });
  };
  const body = (clear: boolean) =>
    clear
      ? { campusId, maxPeriodsPerDay: null, maxPeriodsPerWeek: null, note: '', slots: [] }
      : { campusId, maxPeriodsPerDay: perDay || null, maxPeriodsPerWeek: perWeek || null, note, slots: [...marks.values()] };

  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Availability of {row?.teacher.name}</DialogTitle>
          <DialogDescription>
            Choose a mark, then click the periods it applies to. Click a marked period again to clear it. {row ? `${row.lessons} lessons a week at this campus.` : ''}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="flex flex-wrap gap-2" aria-label="Mark to apply">
          {[...TEACHER_PERIOD_PREFERENCES, 'CLEAR' as const].map((p) => (
            <Button key={p} type="button" size="sm" variant={brush === p ? 'default' : 'outline'} aria-pressed={brush === p} onClick={() => setBrush(p)} title={p === 'CLEAR' ? 'Remove marks' : TEACHER_PERIOD_PREFERENCE_HINTS[p]}>
              {p === 'CLEAR' ? 'Clear' : TEACHER_PERIOD_PREFERENCE_LABELS[p]}
            </Button>
          ))}
        </fieldset>

        <div className="space-y-4">
          {shifts.map((shift) => (
            <div key={shift.id} className="overflow-x-auto rounded-lg border">
              {shifts.length > 1 && <p className="border-b bg-muted/40 px-3 py-2 text-sm font-medium">{shift.name}</p>}
              <table className="w-full min-w-[640px] border-collapse text-sm">
                <thead>
                  <tr className="bg-muted/40">
                    <th className="w-28 border-b px-3 py-2 text-left font-medium">Period</th>
                    {shift.workingDays.map((d) => (
                      <th key={d} className="border-b px-2 py-2 text-left font-medium">
                        {WEEKDAY_LABELS[d]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shift.periods.map((p) =>
                    p.kind !== 'LESSON' ? (
                      <tr key={p.id} className="bg-muted/20 text-xs text-muted-foreground">
                        <td className="border-b px-3 py-1">{p.name}</td>
                        <td className="border-b px-2 py-1" colSpan={shift.workingDays.length}>
                          {p.startTime}–{p.endTime}
                        </td>
                      </tr>
                    ) : (
                      <tr key={p.id}>
                        <td className="border-b px-3 py-1.5">
                          <p className="font-medium">{p.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {p.startTime}–{p.endTime}
                          </p>
                        </td>
                        {shift.workingDays.map((d) => {
                          const m = marks.get(keyOf(p.id, d));
                          return (
                            <td key={d} className="border-b p-1">
                              <button
                                type="button"
                                onClick={() => paint(p.id, d)}
                                aria-label={`${WEEKDAY_LABELS[d]} ${p.name}: ${m ? TEACHER_PERIOD_PREFERENCE_LABELS[m.preference] : 'Available'}`}
                                className={cn('h-9 w-full rounded-md border px-2 text-left text-xs hover:bg-accent', m ? MARK_STYLE[m.preference] : 'border-dashed text-muted-foreground')}
                              >
                                {m ? TEACHER_PERIOD_PREFERENCE_LABELS[m.preference] : 'Available'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="av-day">Most lessons a day</Label>
            <Input id="av-day" type="number" min="1" max="20" value={perDay} onChange={(e) => setPerDay(e.target.value)} placeholder="No limit" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="av-week">Most lessons a week</Label>
            <Input id="av-week" type="number" min="1" max="80" value={perWeek} onChange={(e) => setPerWeek(e.target.value)} placeholder="No limit" />
          </div>
          <div className="grid gap-1.5 sm:col-span-3">
            <Label htmlFor="av-note">Note</Label>
            <Textarea id="av-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Part-time: teaches at another school on Monday mornings" />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => save.mutate(body(true))} disabled={save.isPending || !row?.rule}>
            Remove all rules
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button onClick={() => save.mutate(body(false))} loading={save.isPending}>
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DoublePeriodCell({ row }: { row: DoubleRow }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(String(row.doublePeriods));
  useEffect(() => setValue(String(row.doublePeriods)), [row.doublePeriods]);
  const max = Math.floor(row.periodsPerWeek / 2);
  const save = useMutation({
    mutationFn: () => api.patch(`/timetables/setup/double-periods/${row.id}`, { doublePeriods: Number(value) || 0 }),
    onSuccess: () => {
      toast.success(`${row.schoolClass.name} ${row.subject.name}: ${Number(value) || 0} double period${Number(value) === 1 ? '' : 's'} a week`);
      void queryClient.invalidateQueries({ queryKey: ['timetable'] });
    },
    onError: (e) => {
      toast.error(errorText(e, 'The double periods could not be saved.'));
      setValue(String(row.doublePeriods));
    },
  });
  return (
    <div className="flex items-center justify-end gap-2">
      <Input
        aria-label={`Double periods for ${row.schoolClass.name} ${row.subject.name}`}
        type="number"
        min="0"
        max={max}
        className="h-8 w-20 text-right"
        value={value}
        disabled={max === 0}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button size="sm" variant="outline" onClick={() => save.mutate()} disabled={save.isPending || Number(value) === row.doublePeriods}>
        Save
      </Button>
    </div>
  );
}

export default function TimetableSetupPage() {
  const { allowed, preferred } = useCampusesWith('timetable:configure');
  const options = useAcademicOptions();
  const years = options.data?.academicYears ?? [];
  const [campusChoice, setCampusChoice] = useState('');
  const [yearChoice, setYearChoice] = useState('');
  const campusId = campusChoice || preferred;
  const academicYearId = yearChoice || years.find((y) => y.isCurrent)?.id || years[0]?.id || '';
  const [editing, setEditing] = useState<string | null>(null);

  const availability = useQuery({
    queryKey: ['timetable', 'setup', 'availability', campusId, academicYearId],
    queryFn: () => api.get<Availability>('/timetables/setup/availability', { campusId, academicYearId }),
    enabled: !!campusId && !!academicYearId,
  });
  const doubles = useQuery({
    queryKey: ['timetable', 'setup', 'doubles', campusId],
    queryFn: () => api.get<{ items: DoubleRow[] }>('/timetables/setup/double-periods', { campusId }),
    enabled: !!campusId,
  });
  const a = availability.data;
  const editingRow = a?.teachers.find((t) => t.teacher.id === editing) ?? null;

  if (!allowed.length) {
    return (
      <>
        <PageHeader title="Timetable setup" />
        <EmptyState icon={CalendarCog} title="No campus to set up" description="Changing teacher availability needs permission to configure timetables at a campus." />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Timetable setup"
        description="Tell the generator when each teacher can teach and which subjects need two periods in a row. Unavailable periods and limits are never broken; avoided and preferred periods are followed where possible."
      />

      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="ts-campus">Campus</Label>
            <NativeSelect id="ts-campus" value={campusId} onChange={(e) => setCampusChoice(e.target.value)} disabled={allowed.length < 2}>
              {allowed.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ts-year">Academic year</Label>
            <NativeSelect id="ts-year" value={academicYearId} onChange={(e) => setYearChoice(e.target.value)}>
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Teacher availability</CardTitle>
          <CardDescription>Rules apply at this campus in every year. The lesson counts come from this year’s teaching assignments.</CardDescription>
        </CardHeader>
        <CardContent>
          {availability.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : availability.isError ? (
            <Alert variant="destructive">{errorText(availability.error, 'Teacher availability could not be loaded.')}</Alert>
          ) : !a || a.teachers.length === 0 ? (
            <EmptyState icon={CalendarCog} title="No teachers assigned yet" description="Assign teachers to section subjects under Academics first." />
          ) : a.shifts.length === 0 ? (
            <EmptyState icon={CalendarCog} title="No periods defined" description="Add shifts and periods for this campus before marking availability." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead className="text-right">Lessons a week</TableHead>
                  <TableHead>Rules</TableHead>
                  <TableHead className="hidden lg:table-cell">Last changed</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {a.teachers.map((t) => (
                  <TableRow key={t.teacher.id}>
                    <TableCell className="font-medium">
                      {t.teacher.name}
                      {t.rule?.note && <p className="text-xs font-normal text-muted-foreground">{t.rule.note}</p>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{t.lessons}</TableCell>
                    <TableCell>{t.rule ? ruleSummary(t.rule) : <Badge variant="muted">{ruleSummary(null)}</Badge>}</TableCell>
                    <TableCell className="hidden text-muted-foreground lg:table-cell">{t.rule ? formatDateTime(t.rule.updatedAt) : '—'}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => setEditing(t.teacher.id)}>
                        Edit
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Double periods</CardTitle>
          <CardDescription>
            How many of a subject’s weekly periods are taught as two lessons in a row, on different days and never across a break. Each double uses two of the weekly periods.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {doubles.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : doubles.isError ? (
            <Alert variant="destructive">{errorText(doubles.error, 'Double periods could not be loaded.')}</Alert>
          ) : !doubles.data?.items.length ? (
            <EmptyState icon={CalendarCog} title="No class subjects yet" description="Set periods a week for class subjects under Academics first." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Class</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead className="text-right">Periods a week</TableHead>
                  <TableHead className="text-right">Double periods</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {doubles.data.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{r.schoolClass.name}</TableCell>
                    <TableCell className="font-medium">{r.subject.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.periodsPerWeek}</TableCell>
                    <TableCell>
                      <DoublePeriodCell row={r} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {a && <AvailabilityDialog campusId={campusId} shifts={a.shifts} row={editingRow} onClose={() => setEditing(null)} />}
    </div>
  );
}
