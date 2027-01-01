'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarCog, CheckCircle2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { TIMETABLE_STATUSES, TIMETABLE_STATUS_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert } from '@school/ui/display';
import { Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { useAcademicOptions } from '@/features/students/shared';
import { TimetableStatusBadge, type TimetableCheck, type TimetableRow } from '@/features/timetable/shared';

function GenerateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('timetable:create');
  const options = useAcademicOptions(open);
  const years = options.data?.academicYears ?? [];
  const defaultYear = years.find((y) => y.isCurrent)?.id ?? years[0]?.id ?? '';
  const [v, setV] = useState({ campusId: '', academicYearId: '', name: '', timeLimitSeconds: '20' });
  const [busy, setBusy] = useState(false);
  const campusId = v.campusId || preferred;
  const academicYearId = v.academicYearId || defaultYear;
  const check = useQuery({
    queryKey: ['timetable', 'check', campusId, academicYearId],
    queryFn: () => api.get<TimetableCheck>('/timetables/check', { campusId, academicYearId }),
    enabled: open && !!campusId && !!academicYearId,
  });
  const generate = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ id: string; number: string; lessonCount: number; solveMs: number }>('/timetables', {
        campusId,
        academicYearId,
        name: v.name,
        timeLimitSeconds: Number(v.timeLimitSeconds) || 20,
      });
      toast.success(`Timetable ${res.number} generated · ${res.lessonCount} lessons in ${(res.solveMs / 1000).toFixed(1)} s`);
      await queryClient.invalidateQueries({ queryKey: ['timetable'] });
      onOpenChange(false);
      router.push(`/timetable/${res.id}`);
    } catch (e) {
      toast.error(errorText(e, 'Could not generate the timetable.'));
    } finally {
      setBusy(false);
    }
  };
  const c = check.data;
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Generate a timetable</DialogTitle>
          <DialogDescription>
            The constraint solver (OR-Tools CP-SAT) schedules every subject’s weekly periods with no section, teacher or lab clashes, spreads subjects across the week and keeps free periods at the end of
            the day.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {allowed.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="tt-campus">Campus</Label>
              <NativeSelect id="tt-campus" value={campusId} onChange={(e) => setV({ ...v, campusId: e.target.value })}>
                {allowed.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="tt-year">Academic year</Label>
            <NativeSelect id="tt-year" value={academicYearId} onChange={(e) => setV({ ...v, academicYearId: e.target.value })}>
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="tt-name">Name</Label>
            <Input id="tt-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Term 1 timetable" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="tt-limit">Time limit (seconds)</Label>
            <Input id="tt-limit" type="number" min="5" max="120" value={v.timeLimitSeconds} onChange={(e) => setV({ ...v, timeLimitSeconds: e.target.value })} />
          </div>
        </div>
        {check.isLoading && <p className="text-sm text-muted-foreground">Checking curriculum, teachers and periods…</p>}
        {check.error && <Alert variant="destructive">{errorText(check.error, 'Could not check this campus.')}</Alert>}
        {c && (
          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <p className="flex items-center gap-2 font-medium">
              {c.canGenerate ? <CheckCircle2 className="size-4 text-success" /> : <AlertTriangle className="size-4 text-destructive" />}
              {c.lessons} lessons for {c.sections} sections · {c.teachers} teachers · {c.lessonSlots} lesson periods a week · {c.labRooms} lab room{c.labRooms === 1 ? '' : 's'}
            </p>
            {(c.teachersWithRules > 0 || c.doublePeriods > 0) && (
              <p className="text-muted-foreground">
                {[
                  c.teachersWithRules > 0 && `Availability rules for ${c.teachersWithRules} teacher${c.teachersWithRules === 1 ? '' : 's'}`,
                  c.doublePeriods > 0 && `${c.doublePeriods} double period${c.doublePeriods === 1 ? '' : 's'} to place back to back`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {c.issues.length > 0 && (
              <ul className="space-y-1">
                {c.issues.map((i) => (
                  <li key={i.message} className={i.level === 'error' ? 'text-destructive' : 'text-muted-foreground'}>
                    {i.level === 'error' ? 'Must fix: ' : 'Note: '}
                    {i.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void generate()} loading={busy} disabled={!c?.canGenerate || !v.name.trim()}>
            <Sparkles /> Generate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function TimetablesPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<TimetableRow>[]>(
    () => [
      {
        id: 'name',
        header: 'Timetable',
        meta: { sortField: 'name' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.name}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.number} · {c.row.original.academicYear.name}
            </p>
          </div>
        ),
      },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.campus.name },
      { id: 'lessons', header: 'Lessons', meta: { className: 'text-right' }, cell: (c) => <span className="tabular-nums">{c.row.original.lessonCount}</span> },
      { id: 'created', header: 'Generated', meta: { sortField: 'createdAt', className: 'hidden lg:table-cell' }, cell: (c) => formatDateTime(c.row.original.createdAt) },
      { id: 'status', header: 'Status', cell: (c) => <TimetableStatusBadge status={c.row.original.status} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Timetables"
        description="Generate clash-free timetables, adjust them, and publish one per campus and year."
        actions={
          <div className="flex flex-wrap gap-2">
            {canAny('timetable:configure') && (
              <Button variant="outline" asChild>
                <Link href="/timetable/setup">
                  <CalendarCog /> Teacher availability
                </Link>
              </Button>
            )}
            {canAny('timetable:create') && (
              <Button onClick={() => setOpen(true)}>
                <Sparkles /> Generate timetable
              </Button>
            )}
          </div>
        }
      />
      <DataTable
        endpoint="/timetables"
        queryKey={['timetable', 'list']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Name or number…"
        emptyTitle="No timetables yet"
        emptyDescription="Generate one from the curriculum, teacher assignments and periods."
        onRowClick={(r) => router.push(`/timetable/${r.id}`)}
        toolbar={
          <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
            <option value="">All statuses</option>
            {TIMETABLE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {TIMETABLE_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <GenerateDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
