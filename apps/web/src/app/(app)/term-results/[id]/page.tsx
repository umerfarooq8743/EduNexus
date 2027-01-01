'use client';

import { use, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, FileText, Pencil, Printer, Send, Trash2, Undo2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useCanAt } from '@/features/admissions/dialogs';
import { CoScholasticCard } from '@/features/assessment/co-scholastic';
import { ExamStatusBadge, ordinal, PassBadge, Percent } from '@/features/assessment/shared';
import { TermResultDialog, TermStatusBadge } from '@/features/assessment/term-result';
import type { TermResultDetail, TermResultsResponse } from '@/features/assessment/types';
import { StatCard } from '@/features/students/shared';

export default function TermResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const canAt = useCanAt();
  const [dialog, setDialog] = useState<'edit' | 'publish' | 'withdraw' | 'delete' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sectionId, setSectionId] = useState('');
  const detail = useQuery({ queryKey: ['term-results', id], queryFn: () => api.get<TermResultDetail>(`/term-results/${id}`) });
  const results = useQuery({ queryKey: ['term-results', id, 'results'], queryFn: () => api.get<TermResultsResponse>(`/term-results/${id}/results`) });
  const data = results.data;
  const sections = useMemo(() => [...new Map((data?.items ?? []).map((i) => [i.sectionId, `${i.className} – ${i.sectionName}`])).entries()], [data]);
  if (detail.isLoading) return <Skeleton className="h-96" />;
  if (detail.error || !detail.data) return <Alert variant="destructive">{detail.error?.message ?? 'Result not found.'}</Alert>;
  const term = detail.data;
  const draft = term.status === 'DRAFT';
  const can = (p: Parameters<typeof canAt>[1]) => canAt(term.campusId, p);
  const rows = (data?.items ?? []).filter((i) => !sectionId || i.sectionId === sectionId);
  const incomplete = (data?.items ?? []).filter((i) => !i.isComplete).length;
  const printSection = sectionId || (sections.length === 1 ? sections[0]![0] : '');
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['term-results'] }), queryClient.invalidateQueries({ queryKey: ['exams'] })]);
  const run = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      toast.success(done);
      setDialog(null);
      return true;
    } catch (e) {
      toast.error(errorText(e, 'Something went wrong.'));
      return false;
    }
  };

  return (
    <>
      <PageHeader
        title={term.name}
        description={`${term.academicYear.name}${term.academicSession ? ` · ${term.academicSession.name}` : ''} · ${term.campus.name} · ${term.gradingScale.name} (pass ${term.gradingScale.passingPercent}%)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <TermStatusBadge status={term.status} />
            <Button variant="ghost" asChild>
              <Link href="/term-results">
                <ArrowLeft /> Term results
              </Link>
            </Button>
            {draft && can('exams:edit') && (
              <Button variant="outline" onClick={() => setDialog('edit')}>
                <Pencil /> Edit
              </Button>
            )}
            {draft && can('exams:delete') && term.publications.length === 0 && (
              <Button variant="ghost" size="icon" aria-label="Delete term result" onClick={() => setDialog('delete')}>
                <Trash2 />
              </Button>
            )}
            {draft && can('results:approve') && (
              <Button onClick={() => setDialog('publish')} disabled={!data || data.waitingFor.length > 0 || data.items.length === 0}>
                <Send /> Publish
              </Button>
            )}
            {!draft && can('results:reject') && (
              <Button variant="outline" onClick={() => setDialog('withdraw')}>
                <Undo2 /> Withdraw
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {term.exams.map((e) => (
            <Card key={e.exam.id}>
              <CardContent className="flex items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <Link href={`/exams/${e.exam.id}?tab=results`} className="block truncate font-medium hover:underline">
                    {e.exam.name}
                  </Link>
                  <ExamStatusBadge status={e.exam.status} />
                </div>
                <p className="text-2xl font-semibold tabular-nums">{e.weight}%</p>
              </CardContent>
            </Card>
          ))}
        </div>
        {data && data.waitingFor.length > 0 && <Alert variant="warning">Publish the results of {data.waitingFor.join(' and ')} first. The combined result is calculated from published results.</Alert>}
        {data && !data.published && data.items.length > 0 && (
          <Alert>
            <span>
              <strong>Preview.</strong> Check the results, then publish them. Until then only staff see them.
            </span>
          </Alert>
        )}
        {incomplete > 0 && (
          <Alert variant="info">
            {incomplete === 1 ? '1 student has' : `${incomplete} students have`} no result in one of the exams. Their other exams count for the whole result, and they get no position.
          </Alert>
        )}
        {results.isLoading && <Skeleton className="h-64" />}
        {results.error && <Alert variant="destructive">{results.error.message}</Alert>}
        {data && data.items.length > 0 && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard label="Students" value={data.summary.count} icon={Users} />
              <StatCard label="Pass rate" value={<Percent value={data.summary.passRate} />} icon={CheckCircle2} tone="teal" hint={`${data.summary.passed} passed · ${data.summary.failed} failed`} />
              <StatCard label="Average" value={<Percent value={data.summary.averagePercentage} />} icon={FileText} tone="info" />
            </div>
            <Card>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle className="text-base">{data.published ? 'Published results' : 'Results preview'}</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  {sections.length > 1 && (
                    <NativeSelect aria-label="Section" value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="w-52">
                      <option value="">All sections</option>
                      {sections.map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                  {data.published &&
                    can('report_cards:view') &&
                    (printSection ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/term-results/${id}/report-cards?sectionId=${printSection}`}>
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
                      {term.exams.map((e) => (
                        <TableHead key={e.exam.id} className="hidden text-right lg:table-cell">
                          {e.exam.name}
                        </TableHead>
                      ))}
                      <TableHead className="text-right">Overall</TableHead>
                      <TableHead>Grade</TableHead>
                      <TableHead>Result</TableHead>
                      {data.published && can('report_cards:view') && <TableHead />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((i) => (
                      <TableRow key={i.student.id}>
                        <TableCell className="tabular-nums" title={i.classRank ? `Class rank ${ordinal(i.classRank)}` : undefined}>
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
                        {i.exams.map((e) => (
                          <TableCell key={e.examId} className="hidden text-right lg:table-cell">
                            <Percent value={e.percentage} />
                          </TableCell>
                        ))}
                        <TableCell className="text-right">
                          <Percent value={i.percentage} className="font-medium" />
                        </TableCell>
                        <TableCell>{i.grade ?? '—'}</TableCell>
                        <TableCell>
                          <PassBadge isPass={i.isPass} />
                        </TableCell>
                        {data.published && can('report_cards:view') && (
                          <TableCell className="text-right">
                            <Button size="sm" variant="ghost" asChild>
                              <Link href={`/term-results/${id}/report-cards?studentId=${i.student.id}`}>Report card</Link>
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </>
        )}
        {can('marks:view') && <CoScholasticCard termResultId={id} />}
        {data && data.items.length === 0 && data.waitingFor.length === 0 && <EmptyState icon={FileText} title="No results" description="None of these exams has results you can see." />}
        {term.publications.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Publication history</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {term.publications.map((p) => (
                <p key={p.id}>
                  Published by {p.publishedBy.firstName} {p.publishedBy.lastName} {formatRelative(p.publishedAt)} for {p._count.rows} students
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
      </div>
      {dialog === 'edit' && <TermResultDialog term={term} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={dialog === 'publish'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Publish ${term.name}?`}
        description="The results are saved as a fixed snapshot, report cards become available and families are notified. The exams it is made up of can’t be withdrawn while it is published."
        confirmLabel="Publish"
        onConfirm={async () => {
          if (await run(() => api.post(`/term-results/${id}/publish`), 'Term results published')) await refresh();
        }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Delete ${term.name}?`}
        description="The exams and their results are not affected."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (await run(() => api.delete(`/term-results/${id}`), 'Term result deleted')) router.push('/term-results');
        }}
      />
      <Dialog open={dialog === 'withdraw'} onOpenChange={(o) => !o && !busy && setDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Withdraw {term.name}?</DialogTitle>
            <DialogDescription>Report cards are no longer available. The published snapshot stays in the history, and you can publish again.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="tw-reason">Reason</Label>
            <Textarea id="tw-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={busy}
              disabled={!reason.trim()}
              onClick={async () => {
                setBusy(true);
                if (await run(() => api.post(`/term-results/${id}/withdraw`, { reason }), 'Term results withdrawn')) {
                  setReason('');
                  await refresh();
                }
                setBusy(false);
              }}
            >
              Withdraw
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
