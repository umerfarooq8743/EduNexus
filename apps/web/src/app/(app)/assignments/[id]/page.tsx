'use client';

import { use, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Lock, LockOpen, Pencil, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { SUBMISSION_STATUSES, SUBMISSION_STATUS_LABELS, type SubmissionStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { PageHeader } from '@/components/page-header';
import { useCanAt } from '@/features/admissions/dialogs';
import { AssignmentStatusBadge, formatMarks } from '@/features/assessment/shared';
import type { AssignmentDetail } from '@/features/assessment/types';

interface RowState {
  status: SubmissionStatus;
  submittedOn: string;
  marks: string;
  feedback: string;
}

const HANDED_IN: SubmissionStatus[] = ['SUBMITTED', 'LATE', 'GRADED'];
const MARKS_PATTERN = /^\d+(\.\d{1,2})?$/;

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toRow(s: AssignmentDetail['students'][number]['submission']): RowState {
  return { status: s.status, submittedOn: s.submittedOn ?? '', marks: s.marks === null ? '' : String(s.marks), feedback: s.feedback ?? '' };
}

function rowError(r: RowState, max: number | null): string | null {
  if ((r.status === 'SUBMITTED' || r.status === 'LATE') && !r.submittedOn) return 'Enter the hand-in date';
  if (r.marks.trim() === '') return null;
  if (r.status !== 'GRADED') return 'Marks are only for graded work';
  if (!MARKS_PATTERN.test(r.marks.trim())) return 'Use a number with up to 2 decimals';
  if (max !== null && Number(r.marks) > max) return `Maximum is ${formatMarks(max)}`;
  return null;
}

const same = (a: RowState, b: RowState) => a.status === b.status && a.submittedOn === b.submittedOn && a.marks.trim() === b.marks.trim() && a.feedback.trim() === b.feedback.trim();

function EditDialog({ a, open, onOpenChange, onSaved }: { a: AssignmentDetail; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => Promise<void> }) {
  const [v, setV] = useState({ title: a.title, instructions: a.instructions ?? '', assignedDate: a.assignedDate, dueDate: a.dueDate, maxMarks: a.maxMarks === null ? '' : String(a.maxMarks) });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api.patch(`/assignments/${a.id}`, { ...v, instructions: v.instructions || null, maxMarks: v.maxMarks || null });
      toast.success('Assignment updated');
      await onSaved();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit assignment</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="as-title">Title</Label>
            <Input id="as-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="as-assigned">Assigned on</Label>
            <Input id="as-assigned" type="date" value={v.assignedDate} onChange={(e) => setV({ ...v, assignedDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="as-due">Due on</Label>
            <Input id="as-due" type="date" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="as-max">Maximum marks</Label>
            <Input id="as-max" type="number" min={1} step="0.5" value={v.maxMarks} onChange={(e) => setV({ ...v, maxMarks: e.target.value })} placeholder="Not marked" />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="as-ins">Instructions</Label>
            <Textarea id="as-ins" rows={3} value={v.instructions} onChange={(e) => setV({ ...v, instructions: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!v.title.trim() || !v.dueDate}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function AssignmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const canAt = useCanAt();
  const query = useQuery({ queryKey: ['assignments', 'detail', id], queryFn: () => api.get<AssignmentDetail>(`/assignments/${id}`) });
  const a = query.data;
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [loadedAt, setLoadedAt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'close' | 'reopen' | null>(null);

  if (a && query.dataUpdatedAt !== loadedAt) {
    setLoadedAt(query.dataUpdatedAt);
    setRows(Object.fromEntries(a.students.map((s) => [s.id, toRow(s.submission)])));
  }

  const original = useMemo(() => new Map((a?.students ?? []).map((s) => [s.id, toRow(s.submission)])), [a]);
  const changed = (a?.students ?? []).filter((s) => rows[s.id] && !same(rows[s.id]!, original.get(s.id)!));
  const errors = (a?.students ?? []).filter((s) => rows[s.id] && rowError(rows[s.id]!, a?.maxMarks ?? null) !== null).length;

  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !a) return <Alert variant="destructive">{query.error?.message ?? 'Assignment not found.'}</Alert>;

  const canEdit = a.canManage && canAt(a.campusId, 'assignments:edit');
  const canDelete = a.canManage && canAt(a.campusId, 'assignments:delete');
  const handedIn = a.students.filter((s) => HANDED_IN.includes(s.submission.status)).length;
  const graded = a.students.filter((s) => s.submission.status === 'GRADED').length;
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['assignments'] });
  };
  const update = (studentId: string, patch: Partial<RowState>) => setRows((prev) => ({ ...prev, [studentId]: { ...prev[studentId]!, ...patch } }));
  const setStatus = (studentId: string, status: SubmissionStatus) => {
    const r = rows[studentId]!;
    update(studentId, {
      status,
      submittedOn: HANDED_IN.includes(status) ? r.submittedOn || todayLocal() : '',
      marks: status === 'GRADED' ? r.marks : '',
    });
  };
  const markPendingMissing = () => {
    for (const s of a.students) if (rows[s.id]?.status === 'PENDING') update(s.id, { status: 'MISSING', submittedOn: '', marks: '' });
  };
  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/assignments/${id}/submissions`, {
        records: changed.map((s) => {
          const r = rows[s.id]!;
          return { studentId: s.id, status: r.status, submittedOn: r.submittedOn || null, marks: r.marks.trim() || null, feedback: r.feedback.trim() || null };
        }),
      });
      toast.success(`${changed.length} submission(s) saved`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };
  const overdue = a.status === 'OPEN' && a.dueDate < todayLocal();

  return (
    <>
      <PageHeader
        title={a.title}
        description={`${a.section.schoolClass.name} – ${a.section.name} · ${a.subject.name} · Assigned ${formatDate(a.assignedDate)} · Due ${formatDate(a.dueDate)} · ${a.maxMarks === null ? 'Not marked' : `Out of ${formatMarks(a.maxMarks)}`} · Set by ${a.createdBy.firstName} ${a.createdBy.lastName}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <AssignmentStatusBadge status={a.status} />
            <Button variant="ghost" asChild>
              <Link href="/assignments">
                <ArrowLeft /> Assignments
              </Link>
            </Button>
            {canEdit && (
              <>
                <Button variant="outline" onClick={() => setEditOpen(true)}>
                  <Pencil /> Edit
                </Button>
                <Button variant="outline" onClick={() => setConfirm(a.status === 'OPEN' ? 'close' : 'reopen')}>
                  {a.status === 'OPEN' ? <Lock /> : <LockOpen />} {a.status === 'OPEN' ? 'Close' : 'Reopen'}
                </Button>
              </>
            )}
            {canDelete && handedIn === 0 && (
              <Button variant="ghost" size="icon" aria-label="Delete assignment" onClick={() => setConfirm('delete')}>
                <Trash2 />
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {a.instructions && <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3 text-sm">{a.instructions}</p>}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <span>
            <strong className="tabular-nums">{handedIn}</strong>/{a.students.length} handed in
          </span>
          <span>
            <strong className="tabular-nums">{graded}</strong> graded
          </span>
          {overdue && <span className="text-destructive">Past the due date</span>}
          {canEdit && a.students.some((s) => rows[s.id]?.status === 'PENDING') && (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={markPendingMissing}>
              Mark pending as missing
            </Button>
          )}
        </div>
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-14">Roll</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead className="w-40">Status</TableHead>
                  <TableHead className="w-40">Handed in</TableHead>
                  {a.maxMarks !== null && <TableHead className="w-28">Marks</TableHead>}
                  <TableHead className="hidden lg:table-cell">Feedback</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {a.students.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      No students are enrolled in this section.
                    </TableCell>
                  </TableRow>
                )}
                {a.students.map((s) => {
                  const r = rows[s.id] ?? toRow(s.submission);
                  const error = rowError(r, a.maxMarks);
                  const name = `${s.firstName} ${s.lastName}`;
                  return (
                    <TableRow key={s.id}>
                      <TableCell className="tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</TableCell>
                      <TableCell>
                        <p className="font-medium">{name}</p>
                        <p className="text-xs text-muted-foreground">
                          {s.submission.gradedBy && s.submission.gradedAt
                            ? `Graded by ${s.submission.gradedBy.firstName} ${s.submission.gradedBy.lastName} ${formatRelative(s.submission.gradedAt)}`
                            : s.admissionNumber}
                        </p>
                        {error && <p className="text-xs text-destructive">{error}</p>}
                      </TableCell>
                      <TableCell>
                        <NativeSelect aria-label={`Status for ${name}`} className="h-9" value={r.status} disabled={!canEdit} onChange={(e) => setStatus(s.id, e.target.value as SubmissionStatus)}>
                          {SUBMISSION_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {SUBMISSION_STATUS_LABELS[st]}
                            </option>
                          ))}
                        </NativeSelect>
                      </TableCell>
                      <TableCell>
                        <Input
                          aria-label={`Hand-in date for ${name}`}
                          type="date"
                          className="h-9"
                          value={r.submittedOn}
                          disabled={!canEdit || !HANDED_IN.includes(r.status)}
                          onChange={(e) => update(s.id, { submittedOn: e.target.value })}
                        />
                      </TableCell>
                      {a.maxMarks !== null && (
                        <TableCell>
                          <Input
                            aria-label={`Marks for ${name}`}
                            inputMode="decimal"
                            className="h-9 w-20 tabular-nums"
                            value={r.marks}
                            disabled={!canEdit || r.status !== 'GRADED'}
                            onChange={(e) => update(s.id, { marks: e.target.value })}
                          />
                        </TableCell>
                      )}
                      <TableCell className="hidden lg:table-cell">
                        <Input aria-label={`Feedback for ${name}`} className="h-9" maxLength={1000} value={r.feedback} disabled={!canEdit} onChange={(e) => update(s.id, { feedback: e.target.value })} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        {canEdit && (
          <div className="sticky bottom-0 -mx-4 flex items-center justify-end gap-2 border-t bg-background/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
            {changed.length > 0 && <span className="mr-auto text-sm text-amber-600 dark:text-amber-400">{changed.length} unsaved change(s)</span>}
            <Button onClick={save} loading={saving} disabled={changed.length === 0 || errors > 0}>
              <Save /> Save
            </Button>
          </div>
        )}
      </div>
      {editOpen && <EditDialog a={a} open={editOpen} onOpenChange={setEditOpen} onSaved={refresh} />}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'delete' ? 'Delete this assignment?' : confirm === 'close' ? 'Close this assignment?' : 'Reopen this assignment?'}
        description={
          confirm === 'delete'
            ? 'Nothing has been handed in yet, so it can be removed.'
            : confirm === 'close'
              ? 'Closed assignments stay on record with their submissions and grades.'
              : 'The assignment becomes open again.'
        }
        confirmLabel={confirm === 'delete' ? 'Delete' : confirm === 'close' ? 'Close' : 'Reopen'}
        destructive={confirm === 'delete'}
        onConfirm={async () => {
          try {
            if (confirm === 'delete') {
              await api.delete(`/assignments/${id}`);
              toast.success('Assignment deleted');
              await refresh();
              router.push('/assignments');
            } else {
              await api.patch(`/assignments/${id}`, { status: confirm === 'close' ? 'CLOSED' : 'OPEN' });
              toast.success(confirm === 'close' ? 'Assignment closed' : 'Assignment reopened');
              await refresh();
            }
            setConfirm(null);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Something went wrong.');
          }
        }}
      />
    </>
  );
}
