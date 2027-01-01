'use client';

import { use, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Download, FileUp, Lock, RotateCcw, Save, Send, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Checkbox, Input, Label, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { marksTemplate, readMarksCsv, type ImportedMark, type MarksImportResult } from '@/lib/marks-import';
import { PageHeader } from '@/components/page-header';
import { formatMarks, SheetStatusBadge } from '@/features/assessment/shared';
import type { MarkSheetDetail } from '@/features/assessment/types';
import { WorkflowNotice } from '@/features/workflows/shared';

interface RowState {
  marks: string;
  absent: boolean;
  remarks: string;
}

const MARKS_PATTERN = /^\d+(\.\d{1,2})?$/;

function rowError(row: RowState, max: number): string | null {
  if (row.absent || row.marks.trim() === '') return null;
  const value = row.marks.trim();
  if (!MARKS_PATTERN.test(value)) return 'Use a number with up to 2 decimals';
  if (Number(value) > max) return `Maximum is ${formatMarks(max)}`;
  return null;
}

function initialRows(data: MarkSheetDetail): Record<string, RowState> {
  return Object.fromEntries(
    data.students.map((s) => [
      s.id,
      {
        marks: s.mark && !s.mark.isAbsent && s.mark.marksObtained !== null ? String(s.mark.marksObtained) : '',
        absent: s.mark?.isAbsent ?? false,
        remarks: s.mark?.remarks ?? '',
      },
    ]),
  );
}

/** Checks a CSV file and, only if every row is fine, fills the sheet. Nothing is saved until the teacher saves. */
function ImportDialog({ data, onClose, onApply }: { data: MarkSheetDetail; onClose: () => void; onApply: (marks: ImportedMark[]) => void }) {
  const [file, setFile] = useState<{ name: string; result: MarksImportResult } | null>(null);
  const errors = file?.result.errors ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import marks from CSV</DialogTitle>
          <DialogDescription>Download the template, fill in the Marks column (write “AB” or put “Yes” under Absent for absent students) and save it as CSV. Students are matched by admission number.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="marks-file">CSV file</Label>
          <Input
            id="marks-file"
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const picked = e.target.files?.[0];
              setFile(picked ? { name: picked.name, result: readMarksCsv(await picked.text(), data.students, data.paper.maxMarks) } : null);
            }}
          />
        </div>
        {file && errors.length > 0 && (
          <Alert variant="destructive">
            <div className="space-y-1">
              <p className="font-medium">
                {errors.length === 1 ? '1 problem' : `${errors.length} problems`}. Fix the file and choose it again; nothing was imported.
              </p>
              <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto pl-4 text-sm">
                {errors.slice(0, 50).map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          </Alert>
        )}
        {file && errors.length === 0 && (
          <Alert variant="info">
            <span>
              {file.result.marks.length} of {data.students.length} students will be filled in, {file.result.marks.filter((m) => m.absent).length} of them absent.
              {file.result.blank > 0 && ` ${file.result.blank} left empty in the file won’t change.`} Check the sheet, then save.
            </span>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!file || errors.length > 0}
            onClick={() => {
              onApply(file!.result.marks);
              onClose();
            }}
          >
            Fill in marks
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function MarksEntryPage({ params }: { params: Promise<{ id: string; paperId: string; sectionId: string }> }) {
  const { id, paperId, sectionId } = use(params);
  const queryClient = useQueryClient();
  const url = `/marks/sheets/${paperId}/${sectionId}`;
  const query = useQuery({ queryKey: ['exams', 'sheet', paperId, sectionId], queryFn: () => api.get<MarkSheetDetail>(url) });
  const data = query.data;
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [loadedAt, setLoadedAt] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'submit' | 'review' | 'reopen' | null>(null);
  const [dialog, setDialog] = useState<'return' | 'reopen' | null>(null);
  const [note, setNote] = useState('');
  const [importing, setImporting] = useState(false);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  if (data && query.dataUpdatedAt !== loadedAt) {
    setLoadedAt(query.dataUpdatedAt);
    setRows(initialRows(data));
    setDirty(false);
  }

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const max = data?.paper.maxMarks ?? 0;
  const stats = useMemo(() => {
    const values = Object.values(rows);
    const scored = values.filter((r) => !r.absent && r.marks.trim() !== '' && rowError(r, max) === null).map((r) => Number(r.marks));
    const absent = values.filter((r) => r.absent).length;
    return {
      total: values.length,
      entered: scored.length + absent,
      absent,
      average: scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null,
      highest: scored.length ? Math.max(...scored) : null,
      belowPass: scored.filter((m) => m < (data?.paper.passMarks ?? 0)).length,
      errors: values.filter((r) => rowError(r, max) !== null).length,
    };
  }, [rows, max, data?.paper.passMarks]);

  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !data) return <Alert variant="destructive">{query.error?.message ?? 'Mark sheet not found.'}</Alert>;

  const update = (studentId: string, patch: Partial<RowState>) => {
    setRows((prev) => ({ ...prev, [studentId]: { ...prev[studentId]!, ...patch } }));
    setDirty(true);
  };
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['exams'] });
  };
  const save = async (quiet = false) => {
    const records = data.students.map((s) => {
      const r = rows[s.id]!;
      return {
        studentId: s.id,
        marksObtained: r.absent || r.marks.trim() === '' ? null : Number(r.marks),
        isAbsent: r.absent,
        remarks: r.remarks.trim() || null,
      };
    });
    const res = await api.put<{ saved: number; cleared: number }>(url, { records });
    if (!quiet) toast.success('Marks saved', { description: `${res.saved} saved${res.cleared ? ` · ${res.cleared} cleared` : ''}` });
    setDirty(false);
  };
  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };
  const onSave = () => run('save', () => save());
  const onSubmit = () =>
    run('submit', async () => {
      if (dirty) await save(true);
      await api.post(`${url}/submit`);
      toast.success('Submitted for approval');
    });
  const onApprove = () =>
    run('review', async () => {
      await api.post(`${url}/review`, { decision: 'APPROVE' });
      toast.success('Mark sheet approved');
    });
  const onDialogConfirm = () =>
    run(dialog === 'return' ? 'review' : 'reopen', async () => {
      if (dialog === 'return') {
        await api.post(`${url}/review`, { decision: 'RETURN', note });
        toast.success('Returned to the teacher');
      } else {
        await api.post(`${url}/reopen`, { note });
        toast.success('Mark sheet reopened');
      }
      setDialog(null);
      setNote('');
    });

  const applyImport = (marks: ImportedMark[]) => {
    setRows((prev) => ({ ...prev, ...Object.fromEntries(marks.map((m) => [m.studentId, { marks: m.marks, absent: m.absent, remarks: m.remarks ?? prev[m.studentId]?.remarks ?? '' }])) }));
    setDirty(true);
    toast.success(`${marks.length} students filled in`, { description: 'Check the marks, then save.' });
  };
  const downloadTemplate = () => {
    // The BOM makes Excel read the file as UTF-8.
    const url = URL.createObjectURL(new Blob(['\ufeff', marksTemplate(data.students, rows)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `marks-${data.paper.subject.code}-${data.paper.schoolClass.name}-${data.section.name}.csv`.replace(/[^\w.-]+/g, '-');
    a.click();
    URL.revokeObjectURL(url);
  };

  const focusRow = (index: number) => {
    const el = inputs.current[index];
    if (el) {
      el.focus();
      el.select();
    }
  };
  const { paper, sheet } = data;
  const editable = data.canEdit;

  return (
    <>
      <PageHeader
        title={`${paper.subject.name} · ${paper.schoolClass.name} – ${data.section.name}`}
        description={`${data.exam.name} · Max ${formatMarks(paper.maxMarks)} · Pass ${formatMarks(paper.passMarks)}${paper.paperDate ? ` · Held ${formatDate(paper.paperDate)}` : ''}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SheetStatusBadge status={sheet.status} />
            {editable && data.students.length > 0 && (
              <>
                <Button variant="outline" onClick={downloadTemplate}>
                  <Download /> Template
                </Button>
                <Button variant="outline" onClick={() => setImporting(true)}>
                  <FileUp /> Import CSV
                </Button>
              </>
            )}
            <Button variant="ghost" asChild>
              <Link href={`/exams/${id}?tab=marks`}>
                <ArrowLeft /> Mark sheets
              </Link>
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        {data.lockedReason && (
          <Alert variant="info">
            <Lock />
            <span>{data.lockedReason}</span>
          </Alert>
        )}
        {sheet.reviewNote && sheet.status === 'DRAFT' && (
          <Alert variant="warning">
            <Undo2 />
            <span>
              <strong>
                Returned{sheet.reviewedBy ? ` by ${sheet.reviewedBy.firstName} ${sheet.reviewedBy.lastName}` : ''}
                {sheet.reviewedAt ? ` ${formatRelative(sheet.reviewedAt)}` : ''}:
              </strong>{' '}
              {sheet.reviewNote}
            </span>
          </Alert>
        )}
        {sheet.status === 'SUBMITTED' && sheet.submittedBy && (
          <p className="text-sm text-muted-foreground">
            Submitted by {sheet.submittedBy.firstName} {sheet.submittedBy.lastName}
            {sheet.submittedAt ? ` ${formatRelative(sheet.submittedAt)}` : ''}.
          </p>
        )}
        {sheet.status === 'APPROVED' && sheet.reviewedBy && (
          <p className="text-sm text-muted-foreground">
            Approved by {sheet.reviewedBy.firstName} {sheet.reviewedBy.lastName}
            {sheet.reviewedAt ? ` ${formatRelative(sheet.reviewedAt)}` : ''}.
          </p>
        )}
        <WorkflowNotice workflow={data.workflow} className="text-sm text-muted-foreground" />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['Entered', `${stats.entered}/${stats.total}`],
            ['Absent', stats.absent],
            ['Average', stats.average === null ? '—' : formatMarks(Math.round(stats.average * 100) / 100)],
            ['Highest', formatMarks(stats.highest)],
            ['Below pass', stats.belowPass],
            ['To fix', stats.errors],
          ].map(([label, value]) => (
            <Card key={label as string}>
              <CardContent className="p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className={cn('text-lg font-semibold tabular-nums', label === 'To fix' && stats.errors > 0 && 'text-destructive')}>{value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-14">Roll</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead className="w-36">Marks / {formatMarks(paper.maxMarks)}</TableHead>
                  <TableHead className="w-24">Absent</TableHead>
                  <TableHead className="hidden md:table-cell">Remarks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.students.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No students were enrolled in this section during the exam.
                    </TableCell>
                  </TableRow>
                )}
                {data.students.map((s, index) => {
                  const r = rows[s.id] ?? { marks: '', absent: false, remarks: '' };
                  const error = rowError(r, paper.maxMarks);
                  const below = !error && !r.absent && r.marks.trim() !== '' && Number(r.marks) < paper.passMarks;
                  const name = `${s.firstName} ${s.lastName}`;
                  return (
                    <TableRow key={s.id}>
                      <TableCell className="tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</TableCell>
                      <TableCell>
                        <p className="font-medium">{name}</p>
                        <p className="text-xs text-muted-foreground">{s.admissionNumber}</p>
                      </TableCell>
                      <TableCell>
                        <Input
                          ref={(el) => {
                            inputs.current[index] = el;
                          }}
                          aria-label={`Marks for ${name}`}
                          aria-invalid={error ? true : undefined}
                          inputMode="decimal"
                          className={cn('h-9 w-24 tabular-nums', below && 'text-destructive')}
                          value={r.absent ? '' : r.marks}
                          placeholder={r.absent ? 'Absent' : '—'}
                          disabled={!editable || r.absent}
                          onChange={(e) => update(s.id, { marks: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'ArrowDown') {
                              e.preventDefault();
                              focusRow(index + 1);
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              focusRow(index - 1);
                            }
                          }}
                        />
                        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
                      </TableCell>
                      <TableCell>
                        <Checkbox
                          aria-label={`${name} was absent`}
                          checked={r.absent}
                          disabled={!editable}
                          onCheckedChange={(v) => update(s.id, { absent: v === true, marks: v === true ? '' : r.marks })}
                        />
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <Input
                          aria-label={`Remarks for ${name}`}
                          className="h-9"
                          value={r.remarks}
                          maxLength={300}
                          disabled={!editable}
                          onChange={(e) => update(s.id, { remarks: e.target.value })}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t bg-background/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          {dirty && <span className="mr-auto text-sm text-amber-600 dark:text-amber-400">Unsaved changes</span>}
          {editable && (
            <>
              <Button variant="outline" onClick={onSave} loading={busy === 'save'} disabled={!dirty || stats.errors > 0 || busy !== null}>
                <Save /> Save
              </Button>
              {data.canSubmit && (
                <Button onClick={onSubmit} loading={busy === 'submit'} disabled={stats.errors > 0 || stats.entered < stats.total || busy !== null}>
                  <Send /> Submit for approval
                </Button>
              )}
            </>
          )}
          {data.canReview && (
            <>
              <Button variant="outline" onClick={() => setDialog('return')} disabled={busy !== null}>
                <Undo2 /> Return
              </Button>
              <Button onClick={onApprove} loading={busy === 'review'} disabled={busy !== null}>
                <CheckCircle2 /> Approve
              </Button>
            </>
          )}
          {data.canReopen && (
            <Button variant="outline" onClick={() => setDialog('reopen')} disabled={busy !== null}>
              <RotateCcw /> Reopen
            </Button>
          )}
        </div>
      </div>

      {importing && <ImportDialog data={data} onClose={() => setImporting(false)} onApply={applyImport} />}
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{dialog === 'return' ? 'Return to the teacher?' : 'Reopen this mark sheet?'}</DialogTitle>
            <DialogDescription>
              {dialog === 'return' ? 'The teacher sees your note and can correct the marks before submitting again.' : 'The sheet goes back to draft so marks can be corrected, then needs approval again.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="sheet-note">Note</Label>
            <Textarea id="sheet-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What needs to change?" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button onClick={onDialogConfirm} loading={busy === 'review' || busy === 'reopen'} disabled={!note.trim()}>
              {dialog === 'return' ? 'Return' : 'Reopen'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
