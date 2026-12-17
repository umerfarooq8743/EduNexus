'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NotebookPen } from 'lucide-react';
import { toast } from 'sonner';
import { ASSIGNMENT_STATUSES, ASSIGNMENT_STATUS_LABELS } from '@school/shared';
import { assignmentSchema, type AssignmentInput } from '@school/validation';
import { Button } from '@school/ui/button';
import { Alert } from '@school/ui/display';
import { Input, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { applyServerErrors, Field, FormError } from '@/components/form';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { AssignmentStatusBadge, formatMarks } from '@/features/assessment/shared';
import type { AssignmentOptions, AssignmentRow } from '@/features/assessment/types';

type FormIn = z.input<typeof assignmentSchema>;

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function CreateAssignmentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const options = useQuery({ queryKey: ['assignments', 'options'], queryFn: () => api.get<AssignmentOptions>('/assignments/options'), enabled: open });
  const items = options.data?.items ?? [];
  const defaults = (): FormIn => ({ sectionId: '', subjectId: '', title: '', instructions: null, assignedDate: todayLocal(), dueDate: '', maxMarks: null });
  const form = useForm<FormIn, unknown, AssignmentInput>({ resolver: zodResolver(assignmentSchema), defaultValues: defaults() });
  const { errors, isSubmitting } = form.formState;
  const sectionId = form.watch('sectionId');
  const subjects = items.find((i) => i.sectionId === sectionId)?.subjects ?? [];
  useEffect(() => {
    if (open) {
      form.reset(defaults());
      setError(undefined);
    }
  }, [open]);
  useEffect(() => {
    if (subjects.length === 1) form.setValue('subjectId', subjects[0]!.id);
  }, [sectionId, subjects.length]);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      const a = await api.post<AssignmentRow>('/assignments', values);
      toast.success('Assignment set');
      await queryClient.invalidateQueries({ queryKey: ['assignments'] });
      onOpenChange(false);
      router.push(`/assignments/${a.id}`);
    } catch (e) {
      if (!applyServerErrors(form, e)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>New assignment</DialogTitle>
          <DialogDescription>
            Homework or classwork for one section{options.data?.academicYear ? ` in ${options.data.academicYear.name}` : ''}. Track hand-ins and grade them afterwards.
          </DialogDescription>
        </DialogHeader>
        {options.data && items.length === 0 && (
          <Alert variant="warning">
            {options.data.academicYear ? 'You have no sections or subjects to set work for. Ask an administrator to assign your teaching load.' : 'Set a current academic year first.'}
          </Alert>
        )}
        <form id="assignment-form" onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormError message={error} />
          </div>
          <Field label="Section" error={errors.sectionId?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('sectionId', { onChange: () => form.setValue('subjectId', '') })}>
                <option value="">Choose a section</option>
                {items.map((i) => (
                  <option key={i.sectionId} value={i.sectionId}>
                    {i.className} – {i.sectionName}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Subject" error={errors.subjectId?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('subjectId')} disabled={!sectionId}>
                <option value="">Choose a subject</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Title" error={errors.title?.message} required className="sm:col-span-2">
            {(p) => <Input {...p} placeholder="e.g. Fractions worksheet" {...form.register('title')} />}
          </Field>
          <Field label="Assigned on" error={errors.assignedDate?.message} required>
            {(p) => <Input {...p} type="date" {...form.register('assignedDate')} />}
          </Field>
          <Field label="Due on" error={errors.dueDate?.message} required>
            {(p) => <Input {...p} type="date" {...form.register('dueDate')} />}
          </Field>
          <Field label="Maximum marks" error={errors.maxMarks?.message} hint="Leave blank if not marked">
            {(p) => <Input {...p} type="number" min={1} step="0.5" {...form.register('maxMarks')} />}
          </Field>
          <div />
          <Field label="Instructions" error={errors.instructions?.message} className="sm:col-span-2">
            {(p) => <Textarea {...p} rows={3} {...form.register('instructions')} />}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="assignment-form" loading={isSubmitting} disabled={items.length === 0}>
            Set assignment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function AssignmentsPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const today = todayLocal();
  const columns = useMemo<AppColumnDef<AssignmentRow>[]>(
    () => [
      {
        id: 'title',
        header: 'Assignment',
        meta: { sortField: 'title', label: 'Assignment' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.title}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.subject.name} · {c.row.original.createdBy.firstName} {c.row.original.createdBy.lastName}
            </p>
          </div>
        ),
      },
      {
        id: 'section',
        header: 'Class',
        cell: (c) => `${c.row.original.section.schoolClass.name} – ${c.row.original.section.name}`,
      },
      {
        id: 'dueDate',
        header: 'Due',
        meta: { sortField: 'dueDate' },
        cell: (c) => {
          const overdue = c.row.original.status === 'OPEN' && c.row.original.dueDate < today;
          return <span className={cn('whitespace-nowrap', overdue && 'text-destructive')}>{formatDate(c.row.original.dueDate)}</span>;
        },
      },
      {
        id: 'handedIn',
        header: 'Handed in',
        meta: { className: 'hidden md:table-cell' },
        cell: (c) => <span className="tabular-nums">{`${c.row.original.handedIn ?? 0}/${c.row.original.students ?? 0}`}</span>,
      },
      { id: 'maxMarks', header: 'Marks', meta: { className: 'hidden lg:table-cell' }, cell: (c) => (c.row.original.maxMarks === null ? 'Not marked' : formatMarks(c.row.original.maxMarks)) },
      { id: 'status', header: 'Status', cell: (c) => <AssignmentStatusBadge status={c.row.original.status} /> },
    ],
    [today],
  );
  return (
    <>
      <PageHeader
        title="Assignments"
        description="Homework and classwork per section, with hand-in tracking and grading."
        actions={
          canAny('assignments:create') && (
            <Button onClick={() => setOpen(true)}>
              <NotebookPen /> New assignment
            </Button>
          )
        }
      />
      <DataTable
        endpoint="/assignments"
        queryKey={['assignments', 'list']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Search assignments…"
        onRowClick={(r) => router.push(`/assignments/${r.id}`)}
        emptyTitle="No assignments yet"
        emptyDescription="Set homework or classwork for a section you teach."
        toolbar={
          <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
            <option value="">All statuses</option>
            {ASSIGNMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {ASSIGNMENT_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <CreateAssignmentDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
