'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, GraduationCap, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import {
  Alert,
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
import { Checkbox, Input, Label, NativeSelect } from '@school/ui/form-controls';
import { api, type Paginated } from '@/lib/api';
import { useSession } from '@/lib/session';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useCanAt } from '@/features/admissions/dialogs';
import { localToday, SectionSelect, useAcademicOptions } from '@/features/students/shared';
import type { StudentRow } from '@/features/students/types';

type Outcome = 'PROMOTED' | 'REPEATED';

export default function PromotionsPage() {
  const { canAny } = useSession();
  const canAt = useCanAt();
  const queryClient = useQueryClient();
  const options = useAcademicOptions();
  const [fromSectionId, setFromSectionId] = useState('');
  const [outcome, setOutcome] = useState<Outcome>('PROMOTED');
  const [toYearId, setToYearId] = useState('');
  const [toSectionId, setToSectionId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(localToday());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);

  const from = options.data?.sections.find((s) => s.id === fromSectionId);
  const years = options.data?.academicYears ?? [];
  const currentYear = years.find((y) => y.isCurrent);

  // Default the target year to the one after the current year (or any non-current year).
  useEffect(() => {
    if (toYearId || !years.length) return;
    const next = [...years].filter((y) => !y.isCurrent && (!currentYear || y.startDate > currentYear.startDate)).sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    setToYearId((next ?? years.find((y) => !y.isCurrent))?.id ?? '');
  }, [years, currentYear, toYearId]);

  const students = useQuery({
    queryKey: ['students', 'promotion-source', fromSectionId],
    queryFn: () => api.get<Paginated<StudentRow>>('/students', { sectionId: fromSectionId, status: 'ACTIVE', pageSize: 100 }),
    enabled: !!fromSectionId,
  });
  const roster = useMemo(
    () => [...(students.data?.items ?? [])].sort((a, b) => (a.currentEnrollment?.rollNumber ?? 9999) - (b.currentEnrollment?.rollNumber ?? 9999)),
    [students.data],
  );
  useEffect(() => setSelected(new Set(roster.map((s) => s.id))), [roster]);

  const targets = useMemo(() => {
    if (!options.data || !from) return undefined;
    return {
      ...options.data,
      sections: options.data.sections.filter(
        (s) => canAt(s.campusId, 'promotions:create') && (outcome === 'REPEATED' ? s.classId === from.classId : s.gradeLevel > from.gradeLevel),
      ),
    };
  }, [options.data, from, outcome, canAt]);
  useEffect(() => setToSectionId(''), [fromSectionId, outcome]);
  const to = options.data?.sections.find((s) => s.id === toSectionId);
  const toYear = years.find((y) => y.id === toYearId);
  const sameYear = !!from && roster.some((s) => s.currentEnrollment?.academicYear.id === toYearId);

  const promote = useMutation({
    mutationFn: () =>
      api.post<{ count: number }>('/students/promotions', {
        fromSectionId,
        toSectionId,
        toAcademicYearId: toYearId,
        effectiveDate,
        outcome,
        studentIds: [...selected],
      }),
    onSuccess: async (r) => {
      toast.success(`${r.count} students ${outcome === 'PROMOTED' ? 'promoted' : 'moved to the new year (repeating)'}`);
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      await queryClient.invalidateQueries({ queryKey: ['academics', 'options'] });
      setSelected(new Set());
    },
    onError: (e) => toast.error(e.message),
  });

  if (!canAny('promotions:create')) {
    return (
      <>
        <PageHeader title="Promotions" />
        <Alert variant="destructive">You do not have permission to promote students.</Alert>
      </>
    );
  }

  const ready = from && to && toYearId && selected.size > 0 && !sameYear;
  const allChecked = roster.length > 0 && selected.size === roster.length;

  return (
    <>
      <PageHeader
        title="Promotions"
        description="Move a section's students into the next academic year. Each student's current enrollment is closed and a new one opens; history is kept."
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_auto_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">From</CardTitle>
            <CardDescription>Current section{currentYear ? ` (${currentYear.name})` : ''}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            <Label htmlFor="pr-from">Section</Label>
            <SectionSelect id="pr-from" options={options.data} value={fromSectionId} onChange={setFromSectionId} />
          </CardContent>
        </Card>
        <div className="hidden items-center lg:flex">
          <ArrowRight className="size-6 text-muted-foreground" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">To</CardTitle>
            <CardDescription>Target year and section</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5 sm:col-span-2">
              <Label>Outcome</Label>
              <div className="flex gap-2" role="radiogroup">
                {(
                  [
                    ['PROMOTED', 'Promote to a higher class', GraduationCap],
                    ['REPEATED', 'Repeat the same class', Repeat],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <Button key={key} type="button" role="radio" aria-checked={outcome === key} variant={outcome === key ? 'default' : 'outline'} size="sm" onClick={() => setOutcome(key)}>
                    <Icon /> {label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pr-year">Academic year</Label>
              <NativeSelect id="pr-year" value={toYearId} onChange={(e) => setToYearId(e.target.value)}>
                <option value="">Choose a year</option>
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                    {y.isCurrent ? ' (current)' : ''}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pr-date">Effective date</Label>
              <Input id="pr-date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="pr-to">Section</Label>
              <SectionSelect id="pr-to" options={targets} value={toSectionId} onChange={setToSectionId} placeholder={from ? 'Choose a section' : 'Choose the source section first'} />
              {from && targets?.sections.length === 0 && (
                <p className="text-xs text-destructive">{outcome === 'PROMOTED' ? 'No higher class sections are available.' : 'No sections of this class are available.'}</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {sameYear && <Alert variant="destructive">The target year is the students&apos; current year. Choose the next academic year.</Alert>}
      {!fromSectionId && <EmptyState icon={GraduationCap} title="Choose a section" description="Pick the section whose students you want to promote." />}
      {students.isLoading && <Skeleton className="h-64" />}
      {fromSectionId && students.data && roster.length === 0 && <EmptyState icon={GraduationCap} title="No active students" description="This section has no active students to promote." />}

      {roster.length > 0 && (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle className="text-base">
                {selected.size} of {roster.length} students selected
              </CardTitle>
              <CardDescription>Unselect students who are leaving or need a different placement; handle them from their profile.</CardDescription>
            </div>
            <Button onClick={() => setConfirm(true)} disabled={!ready}>
              {outcome === 'PROMOTED' ? <GraduationCap /> : <Repeat />} {outcome === 'PROMOTED' ? 'Promote' : 'Move'} {selected.size} students
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allChecked ? true : selected.size > 0 ? 'indeterminate' : false}
                      aria-label="Select all"
                      onCheckedChange={(v) => setSelected(v === true ? new Set(roster.map((s) => s.id)) : new Set())}
                    />
                  </TableHead>
                  <TableHead className="w-16">Roll</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead className="hidden md:table-cell">Admission no.</TableHead>
                  <TableHead className="hidden md:table-cell">Current</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roster.map((s) => (
                  <TableRow key={s.id} data-state={selected.has(s.id) ? 'selected' : undefined}>
                    <TableCell>
                      <Checkbox
                        checked={selected.has(s.id)}
                        aria-label={`Select ${s.firstName} ${s.lastName}`}
                        onCheckedChange={(v) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (v === true) next.add(s.id);
                            else next.delete(s.id);
                            return next;
                          })
                        }
                      />
                    </TableCell>
                    <TableCell className="tabular-nums">{s.currentEnrollment?.rollNumber ?? '—'}</TableCell>
                    <TableCell>
                      <Link href={`/students/${s.id}`} className="font-medium hover:underline">
                        {s.firstName} {s.lastName}
                      </Link>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">{s.admissionNumber}</TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {s.currentEnrollment ? `${s.currentEnrollment.schoolClass.name} – ${s.currentEnrollment.section.name} · ${s.currentEnrollment.academicYear.name}` : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`${outcome === 'PROMOTED' ? 'Promote' : 'Move'} ${selected.size} students?`}
        description={
          from && to && toYear
            ? `${from.className} – ${from.name} → ${to.className} – ${to.name} (${toYear.name}), effective ${effectiveDate}. Current enrollments are closed as ${outcome === 'PROMOTED' ? 'promoted' : 'repeated'}; this is recorded in each student's history.`
            : ''
        }
        confirmLabel="Confirm"
        onConfirm={async () => {
          await promote.mutateAsync().catch(() => undefined);
          setConfirm(false);
        }}
      />
    </>
  );
}
