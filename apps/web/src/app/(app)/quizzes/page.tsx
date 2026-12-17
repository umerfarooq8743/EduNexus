'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Library, ListChecks, Play, RotateCcw, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { QUIZ_STATUSES, QUIZ_STATUS_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { EmptyState, PageHeader } from '@/components/page-header';
import type { AssignmentOptions } from '@/features/assessment/types';
import { AvailabilityBadge, formatScore, formatWhen, fromLocalInput, QuizStatusBadge, toLocalInput } from '@/features/quizzes/shared';
import type { MyQuiz, MyQuizzes, QuizRow } from '@/features/quizzes/types';

// ── Student view ─────────────────────────────────────────────────────────────

function StudentQuizCard({ quiz }: { quiz: MyQuiz }) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const lastSubmitted = [...quiz.attempts].reverse().find((a) => a.status === 'SUBMITTED');
  const start = async () => {
    setStarting(true);
    try {
      const res = await api.post<{ attemptId: string }>(`/quizzes/${quiz.id}/attempts`);
      router.push(`/quizzes/attempts/${res.attemptId}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not start the quiz.');
      setStarting(false);
    }
  };
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-base">{quiz.title}</CardTitle>
          <p className="text-sm text-muted-foreground">{quiz.subject.name}</p>
        </div>
        <AvailabilityBadge availability={quiz.availability} />
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-muted-foreground">
          <span>Opens {formatWhen(quiz.opensAt)}</span>
          <span>Closes {formatWhen(quiz.closesAt)}</span>
          <span>
            {quiz.questions} questions · {quiz.totalMarks} marks
          </span>
          <span className="flex items-center gap-1">
            <Clock className="size-3.5" /> {quiz.timeLimitMinutes ? `${quiz.timeLimitMinutes} min` : 'No time limit'}
          </span>
          <span>
            Attempts {quiz.attemptsUsed}/{quiz.maxAttempts}
          </span>
          {quiz.best && (
            <span className="flex items-center gap-1 font-medium text-foreground">
              <Trophy className="size-3.5" /> Best {formatScore(quiz.best.score, quiz.best.maxScore)} ({quiz.best.percentage}%)
            </span>
          )}
        </div>
        {quiz.instructions && <p className="rounded-md bg-muted/50 p-2 text-xs">{quiz.instructions}</p>}
        <div className="flex flex-wrap gap-2">
          {quiz.canStart && (
            <Button onClick={start} loading={starting}>
              {quiz.inProgressAttemptId ? (
                <>
                  <RotateCcw /> Resume quiz
                </>
              ) : (
                <>
                  <Play /> {quiz.attemptsUsed ? 'Try again' : 'Start quiz'}
                </>
              )}
            </Button>
          )}
          {lastSubmitted && (
            <Button variant="outline" asChild>
              <Link href={`/quizzes/attempts/${lastSubmitted.id}`}>View my answers</Link>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function StudentQuizzes({ data }: { data: MyQuizzes }) {
  const groups = [
    { key: 'OPEN', title: 'Open now' },
    { key: 'UPCOMING', title: 'Upcoming' },
    { key: 'ENDED', title: 'Past quizzes' },
  ] as const;
  return (
    <>
      <PageHeader
        title="My quizzes"
        description={`${data.student!.firstName} ${data.student!.lastName}${data.student!.className ? ` · ${data.student!.className} – ${data.student!.sectionName}` : ''}`}
      />
      {data.items.length === 0 && <EmptyState icon={ListChecks} title="No quizzes yet" description="Quizzes your teachers publish for your class appear here." />}
      <div className="space-y-6">
        {groups.map((g) => {
          const items = data.items.filter((q) => q.availability === g.key);
          if (!items.length) return null;
          return (
            <section key={g.key} className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</h2>
              <div className="grid gap-4 lg:grid-cols-2">
                {items.map((q) => (
                  <StudentQuizCard key={q.id} quiz={q} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}

// ── Staff view ───────────────────────────────────────────────────────────────

function CreateQuizDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const options = useQuery({ queryKey: ['quizzes', 'options'], queryFn: () => api.get<AssignmentOptions>('/quizzes/options'), enabled: open });
  const initial = () => ({
    sectionId: '',
    subjectId: '',
    title: '',
    instructions: '',
    opensAt: toLocalInput(new Date().toISOString()),
    closesAt: toLocalInput(new Date(Date.now() + 7 * 86_400_000).toISOString()),
    timeLimitMinutes: '20',
    maxAttempts: '1',
    shuffleQuestions: false,
    showAnswers: true,
  });
  const [v, setV] = useState(initial);
  const [key, setKey] = useState(false);
  const [saving, setSaving] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(initial());
  }
  const items = options.data?.items ?? [];
  const subjects = items.find((i) => i.sectionId === v.sectionId)?.subjects ?? [];
  const save = async () => {
    setSaving(true);
    try {
      const quiz = await api.post<QuizRow>('/quizzes', {
        ...v,
        instructions: v.instructions || null,
        opensAt: fromLocalInput(v.opensAt),
        closesAt: fromLocalInput(v.closesAt),
        timeLimitMinutes: v.timeLimitMinutes || null,
      });
      toast.success('Quiz created', { description: 'Add questions, then publish it.' });
      await queryClient.invalidateQueries({ queryKey: ['quizzes'] });
      onOpenChange(false);
      router.push(`/quizzes/${quiz.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create the quiz.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>New quiz</DialogTitle>
          <DialogDescription>An online quiz for one section. Students sign in to take it; objective questions are marked automatically.</DialogDescription>
        </DialogHeader>
        {options.data && items.length === 0 && <Alert variant="warning">You have no sections or subjects to set quizzes for.</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="qz-section">Section</Label>
            <NativeSelect id="qz-section" value={v.sectionId} onChange={(e) => {
              const sectionId = e.target.value;
              const subs = items.find((i) => i.sectionId === sectionId)?.subjects ?? [];
              setV({ ...v, sectionId, subjectId: subs.length === 1 ? subs[0]!.id : '' });
            }}>
              <option value="">Choose a section</option>
              {items.map((i) => (
                <option key={i.sectionId} value={i.sectionId}>
                  {i.className} – {i.sectionName}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qz-subject">Subject</Label>
            <NativeSelect id="qz-subject" value={v.subjectId} disabled={!v.sectionId} onChange={(e) => setV({ ...v, subjectId: e.target.value })}>
              <option value="">Choose a subject</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="qz-title">Title</Label>
            <Input id="qz-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Fractions — weekly quiz" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qz-opens">Opens</Label>
            <Input id="qz-opens" type="datetime-local" value={v.opensAt} onChange={(e) => setV({ ...v, opensAt: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qz-closes">Closes</Label>
            <Input id="qz-closes" type="datetime-local" value={v.closesAt} onChange={(e) => setV({ ...v, closesAt: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qz-limit">Time limit (minutes)</Label>
            <Input id="qz-limit" type="number" min={1} max={600} value={v.timeLimitMinutes} onChange={(e) => setV({ ...v, timeLimitMinutes: e.target.value })} placeholder="No limit" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qz-attempts">Attempts allowed</Label>
            <Input id="qz-attempts" type="number" min={1} max={10} value={v.maxAttempts} onChange={(e) => setV({ ...v, maxAttempts: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={v.shuffleQuestions} onCheckedChange={(c) => setV({ ...v, shuffleQuestions: c === true })} /> Shuffle question order
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={v.showAnswers} onCheckedChange={(c) => setV({ ...v, showAnswers: c === true })} /> Show answers after it closes
          </label>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="qz-ins">Instructions</Label>
            <Textarea id="qz-ins" rows={2} value={v.instructions} onChange={(e) => setV({ ...v, instructions: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!v.sectionId || !v.subjectId || !v.title.trim() || !v.opensAt || !v.closesAt}>
            Create quiz
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StaffQuizzes() {
  const router = useRouter();
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<QuizRow>[]>(
    () => [
      {
        id: 'title',
        header: 'Quiz',
        meta: { sortField: 'title', label: 'Quiz' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.title}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.subject.name} · {c.row.original.createdBy.firstName} {c.row.original.createdBy.lastName}
            </p>
          </div>
        ),
      },
      { id: 'section', header: 'Class', cell: (c) => `${c.row.original.section.schoolClass.name} – ${c.row.original.section.name}` },
      { id: 'opensAt', header: 'Window', meta: { sortField: 'opensAt' }, cell: (c) => <span className="whitespace-nowrap text-sm">{formatWhen(c.row.original.opensAt)} → {formatWhen(c.row.original.closesAt)}</span> },
      { id: 'questions', header: 'Questions', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.questions ?? 0 },
      { id: 'attempted', header: 'Attempted', meta: { className: 'hidden md:table-cell' }, cell: (c) => <span className="tabular-nums">{`${c.row.original.attempted ?? 0}/${c.row.original.students ?? 0}`}</span> },
      { id: 'status', header: 'Status', cell: (c) => <QuizStatusBadge status={c.row.original.status} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Quizzes"
        description="Online quizzes with automatic marking, a reusable question bank and per-question analysis."
        actions={
          canAny('quizzes:create') && (
            <div className="flex gap-2">
              <Button variant="outline" asChild>
                <Link href="/quizzes/bank">
                  <Library /> Question bank
                </Link>
              </Button>
              <Button onClick={() => setOpen(true)}>
                <ListChecks /> New quiz
              </Button>
            </div>
          )
        }
      />
      <DataTable
        endpoint="/quizzes"
        queryKey={['quizzes', 'list']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Search quizzes…"
        onRowClick={(r) => router.push(`/quizzes/${r.id}`)}
        emptyTitle="No quizzes yet"
        emptyDescription="Create a quiz for a section you teach."
        toolbar={
          <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
            <option value="">All statuses</option>
            {QUIZ_STATUSES.map((s) => (
              <option key={s} value={s}>
                {QUIZ_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <CreateQuizDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export default function QuizzesPage() {
  const my = useQuery({ queryKey: ['quizzes', 'my'], queryFn: () => api.get<MyQuizzes>('/quizzes/my') });
  if (my.isLoading) return <Skeleton className="h-96" />;
  if (my.data?.student) return <StudentQuizzes data={my.data} />;
  return <StaffQuizzes />;
}
