'use client';

import { Suspense, use, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarCheck, CheckCircle2, FileText, ListPlus, Pencil, Plus, Printer, Send, Trash2, Undo2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { EXAM_TYPE_LABELS, EXAM_TYPES, type ExamType } from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
  Badge,
  Card,
  CardContent,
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
import { Checkbox, Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useCanAt } from '@/features/admissions/dialogs';
import { ExamStatusBadge, formatMarks, ordinal, PassBadge, Percent, SheetStatusBadge } from '@/features/assessment/shared';
import type { ExamDetail, PaperRow, Readiness, ResultsResponse, SheetsResponse } from '@/features/assessment/types';
import { WorkflowNotice } from '@/features/workflows/shared';
import { StatCard, useAcademicOptions } from '@/features/students/shared';

function useExam(id: string) {
  return useQuery({ queryKey: ['exams', 'detail', id], queryFn: () => api.get<ExamDetail>(`/exams/${id}`) });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['exams'] });
}

// ── Date sheet ───────────────────────────────────────────────────────────────

interface PaperForm {
  classId: string;
  subjectId: string;
  paperDate: string;
  startTime: string;
  durationMinutes: string;
  maxMarks: string;
  passMarks: string;
}

function PaperDialog({ exam, paper, open, onOpenChange }: { exam: ExamDetail; paper: PaperRow | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const options = useAcademicOptions(open);
  const empty: PaperForm = { classId: '', subjectId: '', paperDate: '', startTime: '', durationMinutes: '', maxMarks: '100', passMarks: '33' };
  const [v, setV] = useState<PaperForm>(empty);
  const [key, setKey] = useState<string | null>(null);
  const formKey = `${open}-${paper?.id ?? 'new'}`;
  if (key !== formKey) {
    setKey(formKey);
    setV(
      paper
        ? {
            classId: paper.classId,
            subjectId: paper.subjectId,
            paperDate: paper.paperDate ?? '',
            startTime: paper.startTime ?? '',
            durationMinutes: paper.durationMinutes ? String(paper.durationMinutes) : '',
            maxMarks: String(paper.maxMarks),
            passMarks: String(paper.passMarks),
          }
        : empty,
    );
  }
  const curriculum = useQuery({
    queryKey: ['academics', 'class-subjects', v.classId],
    queryFn: () => api.get<{ subject: { id: string; name: string; code: string } }[]>('/academics/class-subjects', { classId: v.classId }),
    enabled: open && !paper && !!v.classId,
  });
  const save = useMutation({
    mutationFn: () => {
      const common = { paperDate: v.paperDate || null, startTime: v.startTime || null, durationMinutes: v.durationMinutes || null, maxMarks: v.maxMarks, passMarks: v.passMarks };
      return paper ? api.patch(`/exams/${exam.id}/papers/${paper.id}`, common) : api.post(`/exams/${exam.id}/papers`, { ...common, classId: v.classId, subjectId: v.subjectId });
    },
    onSuccess: async () => {
      toast.success(paper ? 'Paper updated' : 'Paper added');
      await refresh();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  const set = (k: keyof PaperForm) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const taken = new Set(exam.papers.filter((p) => p.classId === v.classId).map((p) => p.subjectId));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{paper ? `${paper.subject.name} · ${paper.schoolClass.name}` : 'Add a paper'}</DialogTitle>
          <DialogDescription>
            Dates must fall between {formatDate(exam.startDate)} and {formatDate(exam.endDate)}.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {!paper && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="pp-class">Class</Label>
                <NativeSelect id="pp-class" value={v.classId} onChange={(e) => setV((x) => ({ ...x, classId: e.target.value, subjectId: '' }))}>
                  <option value="">Choose a class</option>
                  {options.data?.classes
                    .filter((c) => c.campusId === exam.campusId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </NativeSelect>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="pp-subject">Subject</Label>
                <NativeSelect id="pp-subject" value={v.subjectId} onChange={set('subjectId')} disabled={!v.classId}>
                  <option value="">Choose a subject</option>
                  {curriculum.data
                    ?.filter((cs) => !taken.has(cs.subject.id))
                    .map((cs) => (
                      <option key={cs.subject.id} value={cs.subject.id}>
                        {cs.subject.name}
                      </option>
                    ))}
                </NativeSelect>
              </div>
            </>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="pp-date">Date</Label>
            <Input id="pp-date" type="date" min={exam.startDate} max={exam.endDate} value={v.paperDate} onChange={set('paperDate')} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pp-time">Start time</Label>
            <Input id="pp-time" type="time" value={v.startTime} onChange={set('startTime')} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pp-dur">Duration (minutes)</Label>
            <Input id="pp-dur" type="number" min={1} max={600} value={v.durationMinutes} onChange={set('durationMinutes')} />
          </div>
          <div />
          <div className="grid gap-1.5">
            <Label htmlFor="pp-max">Maximum marks</Label>
            <Input id="pp-max" type="number" min={1} step="0.5" value={v.maxMarks} onChange={set('maxMarks')} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pp-pass">Pass marks</Label>
            <Input id="pp-pass" type="number" min={0} step="0.5" value={v.passMarks} onChange={set('passMarks')} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!paper && (!v.classId || !v.subjectId)}>
            {paper ? 'Save' : 'Add paper'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FromCurriculumDialog({ exam, open, onOpenChange }: { exam: ExamDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const options = useAcademicOptions(open);
  const [classIds, setClassIds] = useState<Set<string>>(new Set());
  const [maxMarks, setMaxMarks] = useState('100');
  const [passMarks, setPassMarks] = useState('33');
  const classes = options.data?.classes.filter((c) => c.campusId === exam.campusId) ?? [];
  const save = useMutation({
    mutationFn: () => api.post<{ created: number; skipped: number }>(`/exams/${exam.id}/papers/from-curriculum`, { classIds: [...classIds], maxMarks, passMarks }),
    onSuccess: async (r) => {
      toast.success(`${r.created} paper(s) added`, { description: r.skipped ? `${r.skipped} already existed` : undefined });
      await refresh();
      setClassIds(new Set());
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add papers from the curriculum</DialogTitle>
          <DialogDescription>One paper per curriculum subject for each selected class. Existing papers are kept. Set dates afterwards.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <Label>Classes</Label>
            <Button variant="ghost" size="sm" onClick={() => setClassIds(new Set(classIds.size === classes.length ? [] : classes.map((c) => c.id)))}>
              {classIds.size === classes.length && classes.length > 0 ? 'Clear' : 'Select all'}
            </Button>
          </div>
          <div className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto rounded-lg border p-3">
            {classes.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={classIds.has(c.id)}
                  onCheckedChange={(v) =>
                    setClassIds((prev) => {
                      const next = new Set(prev);
                      if (v === true) next.add(c.id);
                      else next.delete(c.id);
                      return next;
                    })
                  }
                />
                {c.name}
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="fc-max">Maximum marks</Label>
              <Input id="fc-max" type="number" min={1} value={maxMarks} onChange={(e) => setMaxMarks(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="fc-pass">Pass marks</Label>
              <Input id="fc-pass" type="number" min={0} value={passMarks} onChange={(e) => setPassMarks(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={classIds.size === 0}>
            Add papers
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DateSheet({ exam, canEdit }: { exam: ExamDetail; canEdit: boolean }) {
  const refresh = useRefresh();
  const [editing, setEditing] = useState<PaperRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [fromCurriculum, setFromCurriculum] = useState(false);
  const [removing, setRemoving] = useState<PaperRow | null>(null);
  const editable = canEdit && exam.status !== 'PUBLISHED';
  const byClass = useMemo(() => {
    const map = new Map<string, PaperRow[]>();
    for (const p of exam.papers) map.set(p.schoolClass.name, [...(map.get(p.schoolClass.name) ?? []), p]);
    return [...map.entries()];
  }, [exam.papers]);
  return (
    <div className="space-y-4">
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setFromCurriculum(true)}>
            <ListPlus /> Add from curriculum
          </Button>
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus /> Add paper
          </Button>
        </div>
      )}
      {exam.papers.length === 0 && <EmptyState icon={CalendarCheck} title="No papers yet" description="Add papers from each class's curriculum, then set their dates." />}
      {byClass.map(([className, papers]) => (
        <Card key={className}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{className}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="hidden sm:table-cell">Time</TableHead>
                  <TableHead className="text-right">Max</TableHead>
                  <TableHead className="text-right">Pass</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Marks entered</TableHead>
                  {editable && <TableHead className="w-20" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {papers.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.subject.name}</TableCell>
                    <TableCell>{p.paperDate ? formatDate(p.paperDate) : <span className="text-muted-foreground">Not set</span>}</TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {p.startTime ?? '—'}
                      {p.durationMinutes ? ` · ${p.durationMinutes} min` : ''}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMarks(p.maxMarks)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMarks(p.passMarks)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{p._count.marks}</TableCell>
                    {editable && (
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button size="icon-sm" variant="ghost" aria-label={`Edit ${p.subject.name}`} onClick={() => setEditing(p)}>
                            <Pencil />
                          </Button>
                          {p._count.marks === 0 && (
                            <Button size="icon-sm" variant="ghost" aria-label={`Remove ${p.subject.name}`} onClick={() => setRemoving(p)}>
                              <Trash2 />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}
      <PaperDialog exam={exam} paper={editing} open={adding || editing !== null} onOpenChange={(o) => !o && (setAdding(false), setEditing(null))} />
      <FromCurriculumDialog exam={exam} open={fromCurriculum} onOpenChange={setFromCurriculum} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove paper?"
        description={`${removing?.subject.name ?? ''} for ${removing?.schoolClass.name ?? ''} will be removed from the date sheet.`}
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          try {
            await api.delete(`/exams/${exam.id}/papers/${removing!.id}`);
            toast.success('Paper removed');
            setRemoving(null);
            await refresh();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not remove the paper.');
          }
        }}
      />
    </div>
  );
}

// ── Marks progress ───────────────────────────────────────────────────────────

function MarksProgress({ exam }: { exam: ExamDetail }) {
  const [status, setStatus] = useState('');
  const query = useQuery({ queryKey: ['exams', 'sheets', exam.id], queryFn: () => api.get<SheetsResponse>('/marks/sheets', { examId: exam.id }) });
  const items = (query.data?.items ?? []).filter((i) => !status || (status === 'NONE' ? i.status === null : i.status === status));
  return (
    <div className="space-y-4">
      {exam.status === 'DRAFT' && <Alert>Marks entry opens once the exam is scheduled.</Alert>}
      <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-52">
        <option value="">All mark sheets</option>
        <option value="NONE">Not started</option>
        <option value="DRAFT">In progress</option>
        <option value="SUBMITTED">Awaiting approval</option>
        <option value="APPROVED">Approved</option>
      </NativeSelect>
      {query.isLoading && <Skeleton className="h-64" />}
      {query.data && query.data.items.length === 0 && (
        <EmptyState icon={Users} title="No mark sheets for you" description="Mark sheets appear for the subjects and sections you teach once papers are added." />
      )}
      {items.length > 0 && (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Class</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead className="text-right">Progress</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Last action</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((i) => (
                  <TableRow key={`${i.paperId}-${i.sectionId}`}>
                    <TableCell className="font-medium">
                      {i.className} – {i.sectionName}
                    </TableCell>
                    <TableCell>{i.subject.name}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {i.marked}/{i.enrolled}
                    </TableCell>
                    <TableCell>
                      <SheetStatusBadge status={i.status} />
                      <WorkflowNotice workflow={i.workflow} />
                    </TableCell>
                    <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                      {i.reviewedBy ? `Reviewed by ${i.reviewedBy.firstName} ${i.reviewedBy.lastName}` : i.submittedBy ? `Submitted by ${i.submittedBy.firstName} ${i.submittedBy.lastName}` : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant={i.canReview ? 'default' : 'ghost'} asChild>
                        <Link href={`/exams/${exam.id}/marks/${i.paperId}/${i.sectionId}`}>{i.canReview ? 'Review' : i.status === 'APPROVED' ? 'View' : 'Enter marks'}</Link>
                      </Button>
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

// ── Results ──────────────────────────────────────────────────────────────────

function Results({ exam }: { exam: ExamDetail }) {
  const canAt = useCanAt();
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const [sectionId, setSectionId] = useState('');
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const readiness = useQuery({ queryKey: ['exams', 'readiness', exam.id], queryFn: () => api.get<Readiness>(`/results/exams/${exam.id}/readiness`) });
  const results = useQuery({ queryKey: ['exams', 'results', exam.id], queryFn: () => api.get<ResultsResponse>(`/results/exams/${exam.id}`) });
  const afterChange = async () => {
    await refresh();
    await queryClient.invalidateQueries({ queryKey: ['exams'] });
  };
  const withdraw = useMutation({
    mutationFn: () => api.post(`/results/exams/${exam.id}/withdraw`, { reason }),
    onSuccess: async () => {
      toast.success('Results withdrawn');
      setWithdrawOpen(false);
      setReason('');
      await afterChange();
    },
    onError: (e) => toast.error(e.message),
  });
  const r = readiness.data;
  const data = results.data;
  const sections = useMemo(() => {
    const map = new Map<string, string>();
    for (const i of data?.items ?? []) map.set(i.sectionId, `${i.className} – ${i.sectionName}`);
    return [...map.entries()];
  }, [data]);
  const rows = (data?.items ?? []).filter((i) => !sectionId || i.sectionId === sectionId);
  const canPublish = canAt(exam.campusId, 'results:approve');
  const canWithdraw = canAt(exam.campusId, 'results:reject');
  const canPrint = canAt(exam.campusId, 'report_cards:view');
  const printSection = sectionId || (sections.length === 1 ? sections[0]![0] : '');

  return (
    <div className="space-y-4">
      {r && (
        <Card>
          <CardContent className="flex flex-col gap-4 p-4 md:flex-row md:items-center md:justify-between">
            <div className="flex-1 space-y-2">
              <p className="text-sm font-medium">
                {exam.status === 'PUBLISHED'
                  ? 'Results are published'
                  : r.sheets.total === 0
                    ? 'No mark sheets yet'
                    : `${r.sheets.approved} of ${r.sheets.total} mark sheets approved`}
              </p>
              {exam.status !== 'PUBLISHED' && r.sheets.total > 0 && (
                <>
                  <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={r.sheets.approved} aria-valuemax={r.sheets.total} aria-label="Approved mark sheets">
                    <div className="h-full bg-teal-500 transition-all" style={{ width: `${(r.sheets.approved / r.sheets.total) * 100}%` }} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {r.sheets.submitted} awaiting approval · {r.sheets.draft} in progress · {r.sheets.notStarted} not started
                  </p>
                </>
              )}
            </div>
            <div className="flex gap-2">
              {exam.status === 'SCHEDULED' && canPublish && (
                <Button onClick={() => setPublishOpen(true)} disabled={!r.ready}>
                  <Send /> Publish results
                </Button>
              )}
              {exam.status === 'PUBLISHED' && canWithdraw && (
                <Button variant="outline" onClick={() => setWithdrawOpen(true)}>
                  <Undo2 /> Withdraw results
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {data && !data.published && data.items.length > 0 && (
        <Alert>
          <strong>Preview.</strong> These results are calculated live from the marks entered so far and aren&apos;t visible as published results yet.
        </Alert>
      )}
      {results.isLoading && <Skeleton className="h-64" />}
      {data && data.summary.count > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Students" value={data.summary.count} icon={Users} />
          <StatCard label="Pass rate" value={<Percent value={data.summary.passRate} />} icon={CheckCircle2} tone="teal" hint={`${data.summary.passed} passed · ${data.summary.failed} failed`} />
          <StatCard label="Average" value={<Percent value={data.summary.averagePercentage} />} icon={FileText} tone="info" />
          <StatCard
            label="Grades"
            value={
              <span className="flex flex-wrap gap-1 text-sm">
                {Object.entries(data.summary.gradeDistribution)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([g, n]) => (
                    <Badge key={g} variant="muted">
                      {g}: {n}
                    </Badge>
                  ))}
              </span>
            }
            icon={CalendarCheck}
          />
        </div>
      )}
      {data && data.summary.subjects.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Subject performance</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.summary.subjects.map((s) => (
              <div key={s.subjectCode} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span>{s.subjectName}</span>
                  <span className="tabular-nums text-muted-foreground">
                    avg {s.averagePercentage}% · pass {s.passRate}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className={cn('h-full', s.averagePercentage >= 60 ? 'bg-teal-500' : s.averagePercentage >= 40 ? 'bg-amber-500' : 'bg-destructive')} style={{ width: `${s.averagePercentage}%` }} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {data && data.items.length === 0 && <EmptyState icon={FileText} title="No results yet" description="Results appear as marks are entered." />}
      {data && data.items.length > 0 && (
        <Card>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">{data.published ? 'Published results' : 'Results preview'}</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
            {sections.length > 1 && (
              <NativeSelect aria-label="Section" value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="w-52">
                <option value="">All sections</option>
                {sections.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            )}
            {data.published && canPrint && (printSection ? (
              <Button size="sm" variant="outline" asChild>
                <Link href={`/report-cards/${exam.id}?sectionId=${printSection}`}>
                  <Printer /> Section report cards
                </Link>
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">Choose a section to print all its report cards.</p>
            ))}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">Rank</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead className="hidden md:table-cell">Class</TableHead>
                  <TableHead className="text-right">Marks</TableHead>
                  <TableHead className="text-right">%</TableHead>
                  <TableHead>Grade</TableHead>
                  <TableHead>Result</TableHead>
                  {data.published && canPrint && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((i) => (
                  <TableRow key={i.student.id}>
                    <TableCell className="tabular-nums" title={`Class rank ${ordinal(i.classRank)}`}>
                      {ordinal(i.sectionRank)}
                    </TableCell>
                    <TableCell>
                      <Link href={`/students/${i.student.id}`} className="font-medium hover:underline">
                        {i.student.firstName} {i.student.lastName}
                      </Link>
                      <p className="text-xs text-muted-foreground">{i.student.admissionNumber}</p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {i.className} – {i.sectionName}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMarks(i.totalObtained)}/{formatMarks(i.totalMax)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Percent value={i.percentage} />
                    </TableCell>
                    <TableCell>{i.grade ?? '—'}</TableCell>
                    <TableCell>
                      <PassBadge isPass={i.isPass} incomplete={i.incomplete} />
                    </TableCell>
                    {data.published && canPrint && (
                      <TableCell className="text-right">
                        <Button size="sm" variant="ghost" asChild>
                          <Link href={`/report-cards/${exam.id}/${i.student.id}`}>Report card</Link>
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {r && r.publications.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Publication history</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {r.publications.map((p) => (
              <p key={p.id}>
                Published by {p.publishedBy.firstName} {p.publishedBy.lastName} {formatRelative(p.publishedAt)} for {p._count.results} students
                {p.withdrawnAt && (
                  <span className="text-muted-foreground">
                    {' '}
                    — withdrawn by {p.withdrawnBy?.firstName} {p.withdrawnBy?.lastName} {formatRelative(p.withdrawnAt)}: “{p.withdrawReason}”
                  </span>
                )}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        title="Publish results?"
        description="Results are saved as a fixed snapshot and marks are locked. Report cards become available. You can withdraw them later with a reason."
        confirmLabel="Publish"
        onConfirm={async () => {
          try {
            const res = await api.post<{ students: number; passed: number }>(`/results/exams/${exam.id}/publish`);
            toast.success('Results published', { description: `${res.students} students · ${res.passed} passed` });
            setPublishOpen(false);
            await afterChange();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not publish.');
          }
        }}
      />
      <Dialog open={withdrawOpen} onOpenChange={setWithdrawOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Withdraw results?</DialogTitle>
            <DialogDescription>The published snapshot is kept in history. Mark sheets can then be reopened and results published again.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="wd-reason">Reason</Label>
            <Textarea id="wd-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Rechecking requested for Mathematics" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWithdrawOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => withdraw.mutate()} loading={withdraw.isPending} disabled={!reason.trim()}>
              Withdraw
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

function EditExamDialog({ exam, open, onOpenChange }: { exam: ExamDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const [v, setV] = useState({ name: exam.name, type: exam.type, startDate: exam.startDate, endDate: exam.endDate, instructions: exam.instructions ?? '' });
  const save = useMutation({
    mutationFn: () => api.patch(`/exams/${exam.id}`, { ...v, instructions: v.instructions || null }),
    onSuccess: async () => {
      toast.success('Exam updated');
      await refresh();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit exam</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ee-name">Name</Label>
            <Input id="ee-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ee-type">Type</Label>
            <NativeSelect id="ee-type" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as ExamType })}>
              {EXAM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EXAM_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div />
          <div className="grid gap-1.5">
            <Label htmlFor="ee-start">Start date</Label>
            <Input id="ee-start" type="date" value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ee-end">End date</Label>
            <Input id="ee-end" type="date" value={v.endDate} onChange={(e) => setV({ ...v, endDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ee-ins">Instructions</Label>
            <Textarea id="ee-ins" rows={2} value={v.instructions} onChange={(e) => setV({ ...v, instructions: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExamInner({ id }: { id: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab') ?? 'schedule';
  const canAt = useCanAt();
  const refresh = useRefresh();
  const query = useExam(id);
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<'schedule' | 'draft' | 'delete' | null>(null);
  const exam = query.data;
  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !exam) return <Alert variant="destructive">{query.error?.message ?? 'Exam not found.'}</Alert>;
  const canEdit = canAt(exam.campusId, 'exams:edit');
  const canDelete = canAt(exam.campusId, 'exams:delete');
  const setStatus = async (status: 'SCHEDULED' | 'DRAFT') => {
    try {
      await api.post(`/exams/${id}/status`, { status });
      toast.success(status === 'SCHEDULED' ? 'Exam scheduled — marks entry is open' : 'Exam moved back to draft');
      setConfirm(null);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not change the status.');
    }
  };

  return (
    <>
      <PageHeader
        title={exam.name}
        description={`${EXAM_TYPE_LABELS[exam.type]} · ${formatDate(exam.startDate)} – ${formatDate(exam.endDate)} · ${exam.academicYear.name}${exam.academicSession ? ` · ${exam.academicSession.name}` : ''} · ${exam.campus.name} · ${exam.gradingScale.name} (pass ${exam.gradingScale.passingPercent}%)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExamStatusBadge status={exam.status} />
            <Button variant="ghost" asChild>
              <Link href="/exams">
                <ArrowLeft /> Exams
              </Link>
            </Button>
            {canEdit && exam.status !== 'PUBLISHED' && (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil /> Edit
              </Button>
            )}
            {canEdit && exam.status === 'DRAFT' && (
              <Button onClick={() => setConfirm('schedule')} disabled={exam.papers.length === 0}>
                <CalendarCheck /> Schedule
              </Button>
            )}
            {canEdit && exam.status === 'SCHEDULED' && (
              <Button variant="outline" onClick={() => setConfirm('draft')}>
                Back to draft
              </Button>
            )}
            {canDelete && exam.status === 'DRAFT' && (
              <Button variant="ghost" size="icon" aria-label="Delete exam" onClick={() => setConfirm('delete')}>
                <Trash2 />
              </Button>
            )}
          </div>
        }
      />
      {exam.instructions && <p className="mb-4 rounded-lg bg-muted/50 p-3 text-sm">{exam.instructions}</p>}
      <Tabs value={tab} onValueChange={(t) => router.replace(`/exams/${id}?tab=${t}`)}>
        <TabsList>
          <TabsTrigger value="schedule">Date sheet ({exam.papers.length})</TabsTrigger>
          <TabsTrigger value="marks">Marks</TabsTrigger>
          <TabsTrigger value="results">Results</TabsTrigger>
        </TabsList>
        <TabsContent value="schedule">
          <DateSheet exam={exam} canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="marks">
          <MarksProgress exam={exam} />
        </TabsContent>
        <TabsContent value="results">
          <Results exam={exam} />
        </TabsContent>
      </Tabs>
      {editOpen && <EditExamDialog exam={exam} open={editOpen} onOpenChange={setEditOpen} />}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'schedule' ? 'Schedule this exam?' : confirm === 'draft' ? 'Move back to draft?' : 'Delete this exam?'}
        description={
          confirm === 'schedule'
            ? 'Teachers can enter marks for papers that have been held.'
            : confirm === 'draft'
              ? 'Only possible while no marks have been entered.'
              : 'The exam and its date sheet will be deleted.'
        }
        confirmLabel={confirm === 'schedule' ? 'Schedule' : confirm === 'draft' ? 'Move to draft' : 'Delete'}
        destructive={confirm === 'delete'}
        onConfirm={async () => {
          if (confirm === 'delete') {
            try {
              await api.delete(`/exams/${id}`);
              toast.success('Exam deleted');
              router.push('/exams');
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Could not delete.');
            }
          } else if (confirm) await setStatus(confirm === 'schedule' ? 'SCHEDULED' : 'DRAFT');
        }}
      />
    </>
  );
}

export default function ExamPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ExamInner id={id} />
    </Suspense>
  );
}
