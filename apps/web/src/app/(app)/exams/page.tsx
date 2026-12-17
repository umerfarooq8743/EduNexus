'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2 } from 'lucide-react';
import { toast } from 'sonner';
import { EXAM_STATUSES, EXAM_STATUS_LABELS, EXAM_TYPES, EXAM_TYPE_LABELS } from '@school/shared';
import { createExamSchema, type CreateExamInput } from '@school/validation';
import { Button } from '@school/ui/button';
import { Input, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, type Paginated } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { applyServerErrors, Field, FormError } from '@/components/form';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { ExamStatusBadge } from '@/features/assessment/shared';
import type { ExamRow } from '@/features/assessment/types';
import { useAcademicOptions } from '@/features/students/shared';

type FormIn = z.input<typeof createExamSchema>;

function CreateExamDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('exams:create');
  const options = useAcademicOptions(open);
  const [error, setError] = useState<string>();
  const scales = useQuery({
    queryKey: ['master-data', 'grading-scales', 'active'],
    queryFn: () => api.get<Paginated<{ id: string; name: string; isDefault: boolean; isActive: boolean }>>('/master-data/grading-scales', { pageSize: 100 }),
    enabled: open,
  });
  const sessions = useQuery({
    queryKey: ['master-data', 'academic-sessions', 'all'],
    queryFn: () => api.get<Paginated<{ id: string; name: string; academicYearId: string; isActive: boolean }>>('/master-data/academic-sessions', { pageSize: 100 }),
    enabled: open,
  });
  const currentYear = options.data?.academicYears.find((y) => y.isCurrent);
  const defaultScale = scales.data?.items.find((s) => s.isDefault && s.isActive) ?? scales.data?.items.find((s) => s.isActive);
  const defaults = (): FormIn => ({
    campusId: preferred,
    academicYearId: currentYear?.id ?? '',
    academicSessionId: null,
    gradingScaleId: defaultScale?.id ?? '',
    name: '',
    type: 'MIDTERM',
    startDate: '',
    endDate: '',
    instructions: null,
  });
  const form = useForm<FormIn, unknown, CreateExamInput>({ resolver: zodResolver(createExamSchema), defaultValues: defaults() });
  const { errors, isSubmitting } = form.formState;
  const yearId = form.watch('academicYearId');
  useEffect(() => {
    if (open) {
      form.reset(defaults());
      setError(undefined);
    }
  }, [open, currentYear?.id, defaultScale?.id, preferred]);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      const exam = await api.post<ExamRow>('/exams', values);
      toast.success('Exam created', { description: 'Add papers to build the date sheet.' });
      await queryClient.invalidateQueries({ queryKey: ['exams'] });
      onOpenChange(false);
      router.push(`/exams/${exam.id}`);
    } catch (e) {
      if (!applyServerErrors(form, e)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New exam</DialogTitle>
          <DialogDescription>Set up the exam, then add papers (subjects per class) to build the date sheet.</DialogDescription>
        </DialogHeader>
        <form id="exam-form" onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormError message={error} />
          </div>
          <Field label="Exam name" error={errors.name?.message} required className="sm:col-span-2">
            {(p) => <Input {...p} autoFocus placeholder="e.g. Mid-term examination" {...form.register('name')} />}
          </Field>
          <Field label="Type" error={errors.type?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('type')}>
                {EXAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {EXAM_TYPE_LABELS[t]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Campus" error={errors.campusId?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('campusId')}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Academic year" error={errors.academicYearId?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('academicYearId')}>
                <option value="">Choose a year</option>
                {options.data?.academicYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                    {y.isCurrent ? ' (current)' : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Term" error={errors.academicSessionId?.message} hint="Optional">
            {(p) => (
              <NativeSelect {...p} {...form.register('academicSessionId', { setValueAs: (v: string) => v || null })}>
                <option value="">Whole year</option>
                {sessions.data?.items
                  .filter((s) => s.academicYearId === yearId && s.isActive)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Start date" error={errors.startDate?.message} required>
            {(p) => <Input {...p} type="date" {...form.register('startDate')} />}
          </Field>
          <Field label="End date" error={errors.endDate?.message} required>
            {(p) => <Input {...p} type="date" {...form.register('endDate')} />}
          </Field>
          <Field label="Grading scale" error={errors.gradingScaleId?.message} required className="sm:col-span-2">
            {(p) => (
              <NativeSelect {...p} {...form.register('gradingScaleId')}>
                <option value="">Choose a grading scale</option>
                {scales.data?.items
                  .filter((s) => s.isActive)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.isDefault ? ' (default)' : ''}
                    </option>
                  ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Instructions" error={errors.instructions?.message} className="sm:col-span-2" hint="Shown on the date sheet">
            {(p) => <Textarea {...p} rows={2} {...form.register('instructions')} />}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="exam-form" loading={isSubmitting}>
            Create exam
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ExamsPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const options = useAcademicOptions();
  const [status, setStatus] = useState('');
  const [yearId, setYearId] = useState('');
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<ExamRow>[]>(
    () => [
      {
        id: 'name',
        header: 'Exam',
        meta: { sortField: 'name', label: 'Exam' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.name}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.academicYear.name}
              {c.row.original.academicSession ? ` · ${c.row.original.academicSession.name}` : ''}
            </p>
          </div>
        ),
      },
      {
        id: 'startDate',
        header: 'Dates',
        meta: { sortField: 'startDate' },
        cell: (c) => (
          <span className="whitespace-nowrap">
            {formatDate(c.row.original.startDate)} – {formatDate(c.row.original.endDate)}
          </span>
        ),
      },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden lg:table-cell' }, cell: (c) => c.row.original.campus.name },
      { id: 'papers', header: 'Papers', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original._count?.papers ?? 0 },
      { id: 'status', header: 'Status', meta: { sortField: 'status' }, cell: (c) => <ExamStatusBadge status={c.row.original.status} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Exams & results"
        description="Exam setup and date sheets, marks entry with approval, result publication and report cards."
        actions={
          canAny('exams:create') && (
            <Button onClick={() => setOpen(true)}>
              <FilePlus2 /> New exam
            </Button>
          )
        }
      />
      <DataTable
        endpoint="/exams"
        queryKey={['exams', 'list']}
        columns={columns}
        params={{ status: status || undefined, academicYearId: yearId || undefined }}
        searchPlaceholder="Search exams…"
        onRowClick={(r) => router.push(`/exams/${r.id}`)}
        emptyTitle="No exams yet"
        emptyDescription="Create an exam to build its date sheet and collect marks."
        toolbar={
          <>
            <NativeSelect aria-label="Academic year" value={yearId} onChange={(e) => setYearId(e.target.value)} className="w-40">
              <option value="">All years</option>
              {options.data?.academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
              <option value="">All statuses</option>
              {EXAM_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {EXAM_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
      <CreateExamDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
