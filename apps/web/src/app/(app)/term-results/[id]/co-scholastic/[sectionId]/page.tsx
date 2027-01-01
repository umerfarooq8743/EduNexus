'use client';

import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Lock, RotateCcw, Save, Send, Undo2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import { EmptyState, PageHeader } from '@/components/page-header';
import { CoScholasticStatusBadge } from '@/features/assessment/co-scholastic';
import type { CoScholasticSheet } from '@/features/assessment/types';

type Draft = Record<string, { grade: string; remarks: string }>;
const key = (studentId: string, areaId: string) => `${studentId}:${areaId}`;

export default function CoScholasticSheetPage({ params }: { params: Promise<{ id: string; sectionId: string }> }) {
  const { id, sectionId } = use(params);
  const queryClient = useQueryClient();
  const url = `/co-scholastic/term-results/${id}/sections/${sectionId}`;
  const query = useQuery({ queryKey: ['co-scholastic', 'sheet', id, sectionId], queryFn: () => api.get<CoScholasticSheet>(url) });
  const data = query.data;
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [noteFor, setNoteFor] = useState<'return' | 'reopen' | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!data) return;
    const next: Draft = {};
    for (const s of data.students) for (const a of data.areas) next[key(s.id, a.id)] = { grade: s.grades[a.id]?.grade ?? '', remarks: s.grades[a.id]?.remarks ?? '' };
    setDraft(next);
  }, [data]);

  const changes = useMemo(() => {
    if (!data) return [];
    const out: { studentId: string; areaId: string; grade: string | null; remarks: string | null }[] = [];
    for (const s of data.students)
      for (const a of data.areas) {
        const d = draft[key(s.id, a.id)];
        const saved = s.grades[a.id];
        if (!d) continue;
        if ((saved?.grade ?? '') !== d.grade || (saved?.remarks ?? '') !== d.remarks) {
          if (!d.grade && !saved) continue;
          out.push({ studentId: s.id, areaId: a.id, grade: d.grade || null, remarks: d.remarks.trim() || null });
        }
      }
    return out;
  }, [data, draft]);

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast.success(done);
      await queryClient.invalidateQueries({ queryKey: ['co-scholastic'] });
      return true;
    } catch (e) {
      toast.error(errorText(e, 'Something went wrong.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !data) return <Alert variant="destructive">{query.error?.message ?? 'These grades are not available.'}</Alert>;
  const missing = data.students.length * data.areas.length - data.students.reduce((n, s) => n + data.areas.filter((a) => draft[key(s.id, a.id)]?.grade).length, 0);

  return (
    <>
      <PageHeader
        title={`Co-scholastic grades · ${data.section.className} – ${data.section.name}`}
        description={`${data.term.name}. Grades are reported apart from the academic result and never change the percentage.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CoScholasticStatusBadge status={data.sheet.status} />
            <Button variant="ghost" asChild>
              <Link href={`/term-results/${id}`}>
                <ArrowLeft /> Term result
              </Link>
            </Button>
          </div>
        }
      />
      <div className="space-y-4">
        {data.lockedReason && (
          <Alert>
            <Lock className="size-4" /> {data.lockedReason}
          </Alert>
        )}
        {data.sheet.status === 'DRAFT' && data.sheet.reviewNote && (
          <Alert variant="warning">
            Returned by {data.sheet.reviewedBy?.firstName} {data.sheet.reviewedBy?.lastName}
            {data.sheet.reviewedAt ? ` ${formatRelative(data.sheet.reviewedAt)}` : ''}: “{data.sheet.reviewNote}”
          </Alert>
        )}
        {data.sheet.submittedBy && data.sheet.status !== 'DRAFT' && (
          <p className="text-sm text-muted-foreground">
            Submitted by {data.sheet.submittedBy.firstName} {data.sheet.submittedBy.lastName}
            {data.sheet.submittedAt ? ` ${formatRelative(data.sheet.submittedAt)}` : ''}
            {data.sheet.status === 'APPROVED' && data.sheet.reviewedBy ? ` · approved by ${data.sheet.reviewedBy.firstName} ${data.sheet.reviewedBy.lastName}` : ''}
          </p>
        )}
        {data.areas.length === 0 && <EmptyState icon={Users} title="No active co-scholastic areas" description="Add areas such as Conduct under Assessment → Co-scholastic areas." />}
        {data.areas.length > 0 && data.students.length === 0 && <EmptyState icon={Users} title="No students" description="No one was enrolled in this section during the term's exams." />}
        {data.areas.length > 0 && data.students.length > 0 && (
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">Roll</TableHead>
                    <TableHead>Student</TableHead>
                    {data.areas.map((a) => (
                      <TableHead key={a.id}>{a.name}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.students.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</TableCell>
                      <TableCell>
                        <p className="font-medium">
                          {s.firstName} {s.lastName}
                        </p>
                        <p className="text-xs text-muted-foreground">{s.admissionNumber}</p>
                      </TableCell>
                      {data.areas.map((a) => {
                        const k = key(s.id, a.id);
                        const d = draft[k] ?? { grade: '', remarks: '' };
                        const descriptor = a.grades.find((g) => g.grade === d.grade)?.descriptor;
                        return (
                          <TableCell key={a.id} className="min-w-44 align-top">
                            {data.canEdit ? (
                              <div className="space-y-1">
                                <NativeSelect
                                  aria-label={`${a.name} for ${s.firstName} ${s.lastName}`}
                                  value={d.grade}
                                  onChange={(e) => setDraft((x) => ({ ...x, [k]: { ...d, grade: e.target.value } }))}
                                >
                                  <option value="">—</option>
                                  {a.grades.map((g) => (
                                    <option key={g.grade} value={g.grade}>
                                      {g.grade} – {g.descriptor}
                                    </option>
                                  ))}
                                </NativeSelect>
                                <Input
                                  aria-label={`Remarks on ${a.name} for ${s.firstName} ${s.lastName}`}
                                  placeholder="Remarks (optional)"
                                  maxLength={200}
                                  value={d.remarks}
                                  onChange={(e) => setDraft((x) => ({ ...x, [k]: { ...d, remarks: e.target.value } }))}
                                />
                              </div>
                            ) : d.grade ? (
                              <div>
                                <strong>{d.grade}</strong> {descriptor && <span className="text-muted-foreground">{descriptor}</span>}
                                {d.remarks && <p className="text-xs text-muted-foreground">{d.remarks}</p>}
                              </div>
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
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {data.canEdit && (
            <>
              <p className="mr-auto text-sm text-muted-foreground">{missing > 0 ? `${missing} grade(s) still to enter` : 'Every grade is entered'}</p>
              <Button variant="outline" loading={busy} disabled={changes.length === 0} onClick={() => act(() => api.put(url, { records: changes }), 'Grades saved')}>
                <Save /> Save{changes.length ? ` (${changes.length})` : ''}
              </Button>
              <Button disabled={busy || changes.length > 0 || !data.canSubmit || missing > 0} onClick={() => act(() => api.post(`${url}/submit`), 'Grades submitted for approval')}>
                <Send /> Submit
              </Button>
            </>
          )}
          {data.canReview && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setNoteFor('return')}>
                <Undo2 /> Return
              </Button>
              <Button loading={busy} onClick={() => act(() => api.post(`${url}/review`, { decision: 'APPROVE' }), 'Grades approved')}>
                <CheckCircle2 /> Approve
              </Button>
            </>
          )}
          {data.canReopen && (
            <Button variant="outline" disabled={busy} onClick={() => setNoteFor('reopen')}>
              <RotateCcw /> Reopen
            </Button>
          )}
        </div>
      </div>
      <Dialog open={noteFor !== null} onOpenChange={(o) => !o && !busy && setNoteFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{noteFor === 'return' ? 'Return for changes' : 'Reopen approved grades'}</DialogTitle>
            <DialogDescription>{noteFor === 'return' ? 'Say what needs to be fixed. The teacher sees your note.' : 'The grades go back to draft so they can be changed, and must be approved again.'}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="cs-note">{noteFor === 'return' ? 'Note' : 'Reason'}</Label>
            <Textarea id="cs-note" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoteFor(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              loading={busy}
              disabled={!note.trim()}
              onClick={async () => {
                const ok =
                  noteFor === 'return'
                    ? await act(() => api.post(`${url}/review`, { decision: 'RETURN', note }), 'Grades returned')
                    : await act(() => api.post(`${url}/reopen`, { note }), 'Grades reopened');
                if (ok) {
                  setNote('');
                  setNoteFor(null);
                }
              }}
            >
              {noteFor === 'return' ? 'Return' : 'Reopen'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
