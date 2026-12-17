'use client';

import { Suspense, use, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, Library, Lock, Pencil, Plus, Send, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { QUESTION_DIFFICULTY_LABELS, QUESTION_TYPE_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Checkbox, Input, Label, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api, type Paginated } from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState, PageHeader } from '@/components/page-header';
import { StatCard } from '@/features/students/shared';
import { draftFrom, draftPayload, emptyDraft, formatScore, formatWhen, fromLocalInput, QuestionEditor, QuestionKey, QuizStatusBadge, toLocalInput, type QuestionDraft } from '@/features/quizzes/shared';
import type { BankItem, QuizDetail, QuizQuestion, QuizResults } from '@/features/quizzes/types';

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['quizzes'] });
}

// ── Questions ────────────────────────────────────────────────────────────────

function QuestionDialog({ quiz, question, open, onOpenChange }: { quiz: QuizDetail; question: QuizQuestion | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const [draft, setDraft] = useState<QuestionDraft>(emptyDraft());
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const formKey = `${open}-${question?.id ?? 'new'}`;
  if (formKey !== key) {
    setKey(formKey);
    setDraft(question ? draftFrom(question) : emptyDraft());
  }
  const save = async () => {
    setSaving(true);
    try {
      if (question) await api.patch(`/quizzes/${quiz.id}/questions/${question.id}`, draftPayload(draft));
      else await api.post(`/quizzes/${quiz.id}/questions`, draftPayload(draft));
      toast.success(question ? 'Question updated' : 'Question added');
      await refresh();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the question.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{question ? `Edit question ${question.position + 1}` : 'Add a question'}</DialogTitle>
        </DialogHeader>
        <QuestionEditor value={draft} onChange={setDraft} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!draft.text.trim()}>
            {question ? 'Save' : 'Add question'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FromBankDialog({ quiz, open, onOpenChange }: { quiz: QuizDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const bank = useQuery({
    queryKey: ['question-bank', 'for-quiz', quiz.id],
    queryFn: () => api.get<Paginated<BankItem>>('/question-bank', { subjectId: quiz.subjectId, classId: quiz.section.classId, pageSize: 100 }),
    enabled: open,
  });
  const items = (bank.data?.items ?? []).filter((i) => i.campusId === quiz.campusId);
  const used = new Set(quiz.questions.map((q) => q.sourceItemId).filter(Boolean));
  const save = async () => {
    setSaving(true);
    try {
      const res = await api.post<{ added: number }>(`/quizzes/${quiz.id}/questions/from-bank`, { itemIds: picked });
      toast.success(`${res.added} question(s) added`);
      setPicked([]);
      await refresh();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not add the questions.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add from the question bank</DialogTitle>
          <DialogDescription>
            {quiz.subject.name} questions for {quiz.section.schoolClass.name} or any class. They are copied into this quiz.
          </DialogDescription>
        </DialogHeader>
        {bank.isLoading && <Skeleton className="h-40" />}
        {bank.data && items.length === 0 && (
          <Alert>
            No bank questions for {quiz.subject.name} yet. <Link className="underline" href="/quizzes/bank">Open the question bank</Link>.
          </Alert>
        )}
        <div className="space-y-2">
          {items.map((i) => (
            <label key={i.id} className={cn('flex cursor-pointer gap-3 rounded-lg border p-3 text-sm', picked.includes(i.id) && 'border-primary bg-primary/5')}>
              <Checkbox
                aria-label={`Pick: ${i.text}`}
                checked={picked.includes(i.id)}
                onCheckedChange={(c) => setPicked((p) => (c === true ? [...p, i.id] : p.filter((x) => x !== i.id)))}
              />
              <span className="flex-1">
                <span className="font-medium">{i.text}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {QUESTION_TYPE_LABELS[i.type]} · {i.marks} mark(s) · {QUESTION_DIFFICULTY_LABELS[i.difficulty]}
                  {used.has(i.id) ? ' · already in this quiz' : ''}
                </span>
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={picked.length === 0}>
            Add {picked.length || ''} question{picked.length === 1 ? '' : 's'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Questions({ quiz }: { quiz: QuizDetail }) {
  const refresh = useRefresh();
  const [editing, setEditing] = useState<QuizQuestion | null>(null);
  const [adding, setAdding] = useState(false);
  const [fromBank, setFromBank] = useState(false);
  const [removing, setRemoving] = useState<QuizQuestion | null>(null);
  const editable = quiz.canManage && quiz.status === 'DRAFT';
  const move = async (index: number, delta: number) => {
    const ids = quiz.questions.map((q) => q.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    try {
      await api.put(`/quizzes/${quiz.id}/questions/order`, { questionIds: ids });
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not reorder.');
    }
  };
  return (
    <div className="space-y-4">
      {quiz.status !== 'DRAFT' && (
        <Alert variant="info">
          <Lock />
          <span>The question paper is locked because the quiz is {quiz.status === 'PUBLISHED' ? 'published' : 'closed'}. Every student answers the same questions.</span>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-muted-foreground">
          {quiz.questions.length} question{quiz.questions.length === 1 ? '' : 's'} · {quiz.totalMarks} marks
        </p>
        {editable && (
          <>
            <Button variant="outline" onClick={() => setFromBank(true)}>
              <Library /> Add from bank
            </Button>
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add question
            </Button>
          </>
        )}
      </div>
      {quiz.questions.length === 0 && <EmptyState icon={Plus} title="No questions yet" description="Write questions or pick them from the question bank." />}
      {quiz.questions.map((q, i) => (
        <Card key={q.id}>
          <CardContent className="flex gap-4 p-4">
            <div className="flex-1">
              <QuestionKey q={q} number={i + 1} />
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              <Badge variant="muted">
                {QUESTION_TYPE_LABELS[q.type]} · {q.marks} mark{q.marks === 1 ? '' : 's'}
              </Badge>
              {editable && (
                <div className="flex gap-1">
                  <Button size="icon-sm" variant="ghost" aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Move question ${i + 1} down`} disabled={i === quiz.questions.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Edit question ${i + 1}`} onClick={() => setEditing(q)}>
                    <Pencil />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove question ${i + 1}`} onClick={() => setRemoving(q)}>
                    <Trash2 />
                  </Button>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
      <QuestionDialog quiz={quiz} question={editing} open={adding || editing !== null} onOpenChange={(o) => !o && (setAdding(false), setEditing(null))} />
      <FromBankDialog quiz={quiz} open={fromBank} onOpenChange={setFromBank} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this question?"
        description="The remaining questions are renumbered."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          try {
            await api.delete(`/quizzes/${quiz.id}/questions/${removing!.id}`);
            toast.success('Question removed');
            setRemoving(null);
            await refresh();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not remove the question.');
          }
        }}
      />
    </div>
  );
}

// ── Results ──────────────────────────────────────────────────────────────────

function Results({ quiz }: { quiz: QuizDetail }) {
  const query = useQuery({ queryKey: ['quizzes', 'results', quiz.id], queryFn: () => api.get<QuizResults>(`/quizzes/${quiz.id}/results`) });
  if (query.isLoading) return <Skeleton className="h-64" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Could not load results.'}</Alert>;
  const { summary, rows, questions } = query.data;
  return (
    <div className="space-y-4">
      {quiz.status === 'DRAFT' && <Alert>Results appear once the quiz is published and students start answering.</Alert>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Attempted" value={`${summary.attempted}/${summary.students}`} icon={Users} />
        <StatCard label="Average (best attempt)" value={summary.averagePercentage === null ? '—' : `${summary.averagePercentage}%`} icon={Send} tone="info" />
        <StatCard label="Highest" value={summary.highestPercentage === null ? '—' : `${summary.highestPercentage}%`} icon={Send} tone="teal" />
        <StatCard label="Answers to mark" value={summary.pendingReview} icon={Pencil} tone={summary.pendingReview ? 'warning' : 'primary'} />
      </div>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Students</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14">Roll</TableHead>
                <TableHead>Student</TableHead>
                <TableHead>Attempts</TableHead>
                <TableHead className="text-right">Best score</TableHead>
                <TableHead className="text-right">%</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.student.id}>
                  <TableCell className="tabular-nums text-muted-foreground">{r.student.rollNumber ?? '—'}</TableCell>
                  <TableCell>
                    <p className="font-medium">
                      {r.student.firstName} {r.student.lastName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {r.student.admissionNumber}
                      {!r.student.inSection && ' · no longer in this section'}
                    </p>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {r.attempts.length === 0 && <span className="text-sm text-muted-foreground">Not attempted</span>}
                      {r.attempts.map((a) => (
                        <Link key={a.id} href={`/quizzes/attempts/${a.id}`} className="rounded border px-1.5 py-0.5 text-xs hover:bg-muted">
                          #{a.attemptNumber} {a.status === 'IN_PROGRESS' ? 'in progress' : formatScore(a.score, a.maxScore)}
                          {a.autoSubmitted ? ' (timed out)' : ''}
                        </Link>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.best ? formatScore(r.best.score, r.best.maxScore) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.best ? `${r.best.percentage}%` : '—'}</TableCell>
                  <TableCell className="text-right">
                    {r.pendingReview > 0 && r.best && (
                      <Button size="sm" asChild>
                        <Link href={`/quizzes/attempts/${r.attempts.find((a) => a.pendingReview > 0)?.id ?? r.best.attemptId}`}>Mark {r.pendingReview}</Link>
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {summary.attempted > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Question analysis</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {questions.map((q) => (
              <div key={q.questionId} className="space-y-1">
                <div className="flex justify-between gap-4 text-sm">
                  <span className="line-clamp-1">
                    <span className="text-muted-foreground">{q.position + 1}.</span> {q.text}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {q.correctRate ?? 0}% correct · avg {q.averageMarks ?? 0}/{q.marks}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className={cn('h-full', (q.correctRate ?? 0) >= 60 ? 'bg-teal-500' : (q.correctRate ?? 0) >= 40 ? 'bg-amber-500' : 'bg-destructive')} style={{ width: `${q.correctRate ?? 0}%` }} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────

function EditQuizDialog({ quiz, open, onOpenChange }: { quiz: QuizDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const draft = quiz.status === 'DRAFT';
  const [v, setV] = useState({
    title: quiz.title,
    instructions: quiz.instructions ?? '',
    opensAt: toLocalInput(quiz.opensAt),
    closesAt: toLocalInput(quiz.closesAt),
    timeLimitMinutes: quiz.timeLimitMinutes ? String(quiz.timeLimitMinutes) : '',
    maxAttempts: String(quiz.maxAttempts),
    shuffleQuestions: quiz.shuffleQuestions,
    showAnswers: quiz.showAnswers,
  });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const common = { title: v.title, instructions: v.instructions || null, closesAt: fromLocalInput(v.closesAt), maxAttempts: v.maxAttempts };
      await api.patch(
        `/quizzes/${quiz.id}`,
        draft ? { ...common, opensAt: fromLocalInput(v.opensAt), timeLimitMinutes: v.timeLimitMinutes || null, shuffleQuestions: v.shuffleQuestions, showAnswers: v.showAnswers } : common,
      );
      toast.success('Quiz updated');
      await refresh();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Quiz settings</DialogTitle>
          {!draft && <DialogDescription>After publishing you can rename the quiz, extend the closing time and allow more attempts.</DialogDescription>}
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="qs-title">Title</Label>
            <Input id="qs-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qs-opens">Opens</Label>
            <Input id="qs-opens" type="datetime-local" disabled={!draft} value={v.opensAt} onChange={(e) => setV({ ...v, opensAt: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qs-closes">Closes</Label>
            <Input id="qs-closes" type="datetime-local" value={v.closesAt} onChange={(e) => setV({ ...v, closesAt: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qs-limit">Time limit (minutes)</Label>
            <Input id="qs-limit" type="number" min={1} max={600} disabled={!draft} value={v.timeLimitMinutes} onChange={(e) => setV({ ...v, timeLimitMinutes: e.target.value })} placeholder="No limit" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qs-attempts">Attempts allowed</Label>
            <Input id="qs-attempts" type="number" min={draft ? 1 : quiz.maxAttempts} max={10} value={v.maxAttempts} onChange={(e) => setV({ ...v, maxAttempts: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox disabled={!draft} checked={v.shuffleQuestions} onCheckedChange={(c) => setV({ ...v, shuffleQuestions: c === true })} /> Shuffle question order
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox disabled={!draft} checked={v.showAnswers} onCheckedChange={(c) => setV({ ...v, showAnswers: c === true })} /> Show answers after it closes
          </label>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="qs-ins">Instructions</Label>
            <Textarea id="qs-ins" rows={2} value={v.instructions} onChange={(e) => setV({ ...v, instructions: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!v.title.trim()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuizInner({ id }: { id: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab') ?? 'questions';
  const refresh = useRefresh();
  const query = useQuery({ queryKey: ['quizzes', 'detail', id], queryFn: () => api.get<QuizDetail>(`/quizzes/${id}`) });
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<'publish' | 'close' | 'delete' | null>(null);
  const quiz = query.data;
  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !quiz) return <Alert variant="destructive">{query.error?.message ?? 'Quiz not found.'}</Alert>;
  const act = async () => {
    try {
      if (confirm === 'delete') {
        await api.delete(`/quizzes/${id}`);
        toast.success('Quiz deleted');
        await refresh();
        router.push('/quizzes');
        return;
      }
      if (confirm === 'publish') {
        await api.post(`/quizzes/${id}/publish`);
        toast.success('Quiz published', { description: 'Students in the section can take it during its window.' });
      } else {
        const res = await api.post<{ autoSubmitted: number }>(`/quizzes/${id}/close`);
        toast.success('Quiz closed', { description: res.autoSubmitted ? `${res.autoSubmitted} unfinished attempt(s) were submitted.` : undefined });
      }
      setConfirm(null);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.');
    }
  };
  return (
    <>
      <PageHeader
        title={quiz.title}
        description={`${quiz.section.schoolClass.name} – ${quiz.section.name} · ${quiz.subject.name} · ${formatWhen(quiz.opensAt)} → ${formatWhen(quiz.closesAt)} · ${quiz.timeLimitMinutes ? `${quiz.timeLimitMinutes} min` : 'no time limit'} · ${quiz.maxAttempts} attempt${quiz.maxAttempts === 1 ? '' : 's'}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <QuizStatusBadge status={quiz.status} />
            <Button variant="ghost" asChild>
              <Link href="/quizzes">
                <ArrowLeft /> Quizzes
              </Link>
            </Button>
            {quiz.canManage && quiz.status !== 'CLOSED' && (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil /> Settings
              </Button>
            )}
            {quiz.canManage && quiz.status === 'DRAFT' && (
              <Button onClick={() => setConfirm('publish')} disabled={quiz.questions.length === 0}>
                <Send /> Publish
              </Button>
            )}
            {quiz.canManage && quiz.status === 'PUBLISHED' && (
              <Button variant="outline" onClick={() => setConfirm('close')}>
                <Lock /> Close now
              </Button>
            )}
            {quiz.canManage && quiz.status === 'DRAFT' && (
              <Button variant="ghost" size="icon" aria-label="Delete quiz" onClick={() => setConfirm('delete')}>
                <Trash2 />
              </Button>
            )}
          </div>
        }
      />
      {quiz.instructions && <p className="mb-4 rounded-lg bg-muted/50 p-3 text-sm">{quiz.instructions}</p>}
      <Tabs value={tab} onValueChange={(t) => router.replace(`/quizzes/${id}?tab=${t}`)}>
        <TabsList>
          <TabsTrigger value="questions">Questions ({quiz.questions.length})</TabsTrigger>
          <TabsTrigger value="results">Results</TabsTrigger>
        </TabsList>
        <TabsContent value="questions">
          <Questions quiz={quiz} />
        </TabsContent>
        <TabsContent value="results">
          <Results quiz={quiz} />
        </TabsContent>
      </Tabs>
      {editOpen && <EditQuizDialog quiz={quiz} open={editOpen} onOpenChange={setEditOpen} />}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'publish' ? 'Publish this quiz?' : confirm === 'close' ? 'Close the quiz now?' : 'Delete this quiz?'}
        description={
          confirm === 'publish'
            ? 'The questions are locked after publishing. Students can take the quiz between its opening and closing times.'
            : confirm === 'close'
              ? 'Students can no longer start or continue. Unfinished attempts are submitted with the answers saved so far.'
              : 'The draft quiz and its questions will be deleted.'
        }
        confirmLabel={confirm === 'publish' ? 'Publish' : confirm === 'close' ? 'Close quiz' : 'Delete'}
        destructive={confirm === 'delete'}
        onConfirm={act}
      />
    </>
  );
}

export default function QuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <QuizInner id={id} />
    </Suspense>
  );
}
