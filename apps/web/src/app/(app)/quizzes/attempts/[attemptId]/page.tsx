'use client';

import { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, Save, Send, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, Skeleton } from '@school/ui/display';
import { Checkbox, Input, Label, Textarea } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import { api, ApiError } from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { PageHeader } from '@/components/page-header';
import { formatScore, formatWhen } from '@/features/quizzes/shared';
import type { AttemptDetail, AttemptQuestion } from '@/features/quizzes/types';

type Answer = { selectedOptionIds: string[]; textAnswer: string };

function formatClock(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}`;
}

// ── Taking the quiz ──────────────────────────────────────────────────────────

function TakeQuiz({ attempt, onFinished }: { attempt: AttemptDetail; onFinished: () => Promise<void> }) {
  const url = `/quiz-attempts/${attempt.id}`;
  const [answers, setAnswers] = useState<Record<string, Answer>>(() =>
    Object.fromEntries(attempt.questions.map((q) => [q.id, { selectedOptionIds: q.response?.selectedOptionIds ?? [], textAnswer: q.response?.textAnswer ?? '' }])),
  );
  const answersRef = useRef(answers);
  const dirty = useRef(new Set<string>());
  const [version, setVersion] = useState(0);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'error'>('saved');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittedRef = useRef(false);
  // Server-clock offset so a wrong device clock can't stretch the deadline display.
  const [offset] = useState(() => new Date(attempt.serverNow).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset);
  const remaining = new Date(attempt.deadlineAt).getTime() - now;

  const saveNow = useCallback(async (): Promise<boolean> => {
    const ids = [...dirty.current];
    if (ids.length === 0) return true;
    dirty.current = new Set();
    setSaveState('saving');
    try {
      await api.put(`${url}/answers`, {
        answers: ids.map((id) => ({ questionId: id, selectedOptionIds: answersRef.current[id]!.selectedOptionIds, textAnswer: answersRef.current[id]!.textAnswer || null })),
      });
      setSaveState(dirty.current.size ? 'unsaved' : 'saved');
      return true;
    } catch (e) {
      for (const id of ids) dirty.current.add(id);
      setSaveState('error');
      if (e instanceof ApiError && e.status === 409) {
        toast.error(e.message);
        submittedRef.current = true;
        await onFinished();
      } else toast.error(e instanceof Error ? e.message : 'Could not save your answers.');
      return false;
    }
  }, [url, onFinished]);

  const submit = useCallback(async () => {
    if (submittedRef.current) return;
    setSubmitting(true);
    const saved = await saveNow();
    if (!saved && submittedRef.current) return;
    try {
      submittedRef.current = true;
      await api.post(`${url}/submit`);
      toast.success('Quiz submitted');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not submit.');
    } finally {
      setSubmitting(false);
      setConfirmOpen(false);
      await onFinished();
    }
  }, [saveNow, url, onFinished]);

  // Autosave shortly after each change.
  useEffect(() => {
    if (version === 0) return;
    const timer = setTimeout(() => void saveNow(), 1200);
    return () => clearTimeout(timer);
  }, [version, saveNow]);

  // Countdown; submit automatically when time is up.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(timer);
  }, [offset]);
  useEffect(() => {
    if (remaining <= 0 && !submittedRef.current) void submit();
  }, [remaining, submit]);

  useEffect(() => {
    if (saveState === 'saved') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveState]);

  const update = (q: AttemptQuestion, patch: Partial<Answer>) => {
    const next = { ...answersRef.current, [q.id]: { ...answersRef.current[q.id]!, ...patch } };
    answersRef.current = next;
    setAnswers(next);
    dirty.current.add(q.id);
    setSaveState('unsaved');
    setVersion((v) => v + 1);
  };
  const answered = attempt.questions.filter((q) => {
    const a = answers[q.id]!;
    return q.type === 'SHORT_ANSWER' ? a.textAnswer.trim() !== '' : a.selectedOptionIds.length > 0;
  }).length;
  const lowTime = remaining < 60_000;

  return (
    <>
      <div className="sticky top-16 z-20 -mx-4 mb-4 flex flex-wrap items-center gap-3 border-b bg-background/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <span className={cn('flex items-center gap-1.5 font-mono text-lg font-semibold tabular-nums', lowTime && 'text-destructive')} role="timer" aria-label="Time left">
          <Clock className="size-4" /> {formatClock(remaining)}
        </span>
        <span className="text-sm text-muted-foreground">
          {answered}/{attempt.questions.length} answered
        </span>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'All answers saved' : saveState === 'error' ? 'Not saved — retrying on your next change' : 'Unsaved changes'}
        </span>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void saveNow()} disabled={saveState === 'saved' || saveState === 'saving'}>
            <Save /> Save
          </Button>
          <Button size="sm" onClick={() => setConfirmOpen(true)} loading={submitting}>
            <Send /> Submit
          </Button>
        </div>
      </div>
      {attempt.quiz.instructions && <Alert className="mb-4">{attempt.quiz.instructions}</Alert>}
      <ol className="space-y-4">
        {attempt.questions.map((q) => {
          const a = answers[q.id]!;
          return (
            <li key={q.id}>
              <Card>
                <CardContent className="space-y-3 p-4">
                  <div className="flex justify-between gap-4">
                    <p className="font-medium" id={`q-${q.id}`}>
                      <span className="mr-2 text-muted-foreground">{q.number}.</span>
                      {q.text}
                    </p>
                    <Badge variant="muted" className="shrink-0">
                      {q.marks} mark{q.marks === 1 ? '' : 's'}
                    </Badge>
                  </div>
                  {q.type === 'SHORT_ANSWER' ? (
                    <Textarea aria-labelledby={`q-${q.id}`} rows={2} maxLength={2000} value={a.textAnswer} onChange={(e) => update(q, { textAnswer: e.target.value })} placeholder="Type your answer" />
                  ) : q.type === 'MULTIPLE_CHOICE' ? (
                    <div className="space-y-2" role="group" aria-labelledby={`q-${q.id}`}>
                      <p className="text-xs text-muted-foreground">Choose all that apply.</p>
                      {q.options.map((o) => (
                        <label key={o.id} className={cn('flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm', a.selectedOptionIds.includes(o.id) && 'border-primary bg-primary/5')}>
                          <Checkbox
                            aria-label={o.text}
                            checked={a.selectedOptionIds.includes(o.id)}
                            onCheckedChange={(c) => update(q, { selectedOptionIds: c === true ? [...a.selectedOptionIds, o.id] : a.selectedOptionIds.filter((x) => x !== o.id) })}
                          />
                          {o.text}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-2" role="radiogroup" aria-labelledby={`q-${q.id}`}>
                      {q.options.map((o) => (
                        <label key={o.id} className={cn('flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm', a.selectedOptionIds[0] === o.id && 'border-primary bg-primary/5')}>
                          <input type="radio" name={`q-${q.id}`} className="size-4 accent-primary" checked={a.selectedOptionIds[0] === o.id} onChange={() => update(q, { selectedOptionIds: [o.id] })} />
                          {o.text}
                        </label>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ol>
      <div className="mt-6 flex justify-end">
        <Button onClick={() => setConfirmOpen(true)} loading={submitting}>
          <Send /> Submit quiz
        </Button>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Submit your answers?"
        description={
          answered < attempt.questions.length
            ? `You have answered ${answered} of ${attempt.questions.length} questions. Unanswered questions score 0. You can't change answers after submitting.`
            : "You can't change your answers after submitting."
        }
        confirmLabel="Submit"
        onConfirm={submit}
      />
    </>
  );
}

// ── Reviewing an attempt ─────────────────────────────────────────────────────

function ReviewQuestion({ q, revealed, gradeValue, onGrade }: { q: AttemptQuestion; revealed: boolean; gradeValue?: string; onGrade?: (v: string) => void }) {
  const marked = q.marksAwarded !== undefined;
  const pending = marked && q.marksAwarded === null;
  return (
    <Card className={cn(marked && !pending && (q.isCorrect ? 'border-teal-500/40' : 'border-destructive/30'))}>
      <CardContent className="space-y-3 p-4">
        <div className="flex justify-between gap-4">
          <p className="font-medium">
            <span className="mr-2 text-muted-foreground">{q.number}.</span>
            {q.text}
          </p>
          <span className="shrink-0 text-sm tabular-nums">
            {pending ? <Badge variant="warning">To be marked</Badge> : marked ? `${q.marksAwarded ?? 0}/${q.marks}` : `${q.marks} mark${q.marks === 1 ? '' : 's'}`}
          </span>
        </div>
        {q.type === 'SHORT_ANSWER' ? (
          <div className="space-y-1 text-sm">
            <p className="rounded-md bg-muted/50 p-2">{q.response?.textAnswer || <span className="text-muted-foreground">No answer</span>}</p>
            {revealed && q.acceptedAnswers && q.acceptedAnswers.length > 0 && <p className="text-muted-foreground">Accepted: {q.acceptedAnswers.join(' · ')}</p>}
          </div>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {q.options.map((o) => {
              const chosen = q.response?.selectedOptionIds.includes(o.id) ?? false;
              const correct = revealed && (q.correctOptionIds ?? []).includes(o.id);
              return (
                <li key={o.id} className={cn('flex items-center gap-2 rounded-md border px-3 py-2', chosen && 'border-primary', correct && 'bg-teal-500/10')}>
                  {correct ? <CheckCircle2 className="size-4 text-teal-600" aria-label="Correct answer" /> : chosen && revealed ? <XCircle className="size-4 text-destructive" aria-label="Wrong" /> : <span className="size-4" />}
                  <span className="flex-1">{o.text}</span>
                  {chosen && <span className="text-xs text-muted-foreground">Your choice</span>}
                </li>
              );
            })}
            {!q.response && <li className="text-muted-foreground">No answer</li>}
          </ul>
        )}
        {revealed && q.explanation && <p className="text-xs text-muted-foreground">Explanation: {q.explanation}</p>}
        {onGrade && q.type === 'SHORT_ANSWER' && q.response && (
          <div className="flex items-center gap-2">
            <Label htmlFor={`grade-${q.id}`} className="text-sm">
              Marks
            </Label>
            <Input id={`grade-${q.id}`} aria-label={`Marks for question ${q.number}`} className="h-8 w-24" inputMode="decimal" value={gradeValue ?? ''} onChange={(e) => onGrade(e.target.value)} />
            <span className="text-sm text-muted-foreground">/ {q.marks}</span>
            {q.gradedBy && <span className="text-xs text-muted-foreground">Marked by {q.gradedBy.firstName} {q.gradedBy.lastName}</span>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Review({ attempt, onChanged }: { attempt: AttemptDetail; onChanged: () => Promise<void> }) {
  const shortAnswers = attempt.questions.filter((q) => q.type === 'SHORT_ANSWER' && q.response);
  const initial = Object.fromEntries(shortAnswers.map((q) => [q.id, q.marksAwarded === null || q.marksAwarded === undefined ? '' : String(q.marksAwarded)]));
  const [grades, setGrades] = useState<Record<string, string>>(initial);
  const [saving, setSaving] = useState(false);
  const changed = shortAnswers.filter((q) => (grades[q.id] ?? '') !== (initial[q.id] ?? '') && grades[q.id] !== '');
  const saveGrades = async () => {
    setSaving(true);
    try {
      const res = await api.put<{ score: number; maxScore: number }>(`/quiz-attempts/${attempt.id}/grades`, { grades: changed.map((q) => ({ questionId: q.id, marksAwarded: grades[q.id] })) });
      toast.success('Marks saved', { description: `Score is now ${formatScore(res.score, res.maxScore)}` });
      await onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the marks.');
    } finally {
      setSaving(false);
    }
  };
  const student = attempt.view === 'student';
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 p-4">
          <div>
            <p className="text-xs text-muted-foreground">Score</p>
            <p className="text-2xl font-bold tabular-nums">{formatScore(attempt.score, attempt.maxScore)}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Percentage</p>
            <p className="text-2xl font-bold tabular-nums">{attempt.percentage ?? 0}%</p>
          </div>
          <div className="text-sm text-muted-foreground">
            Attempt {attempt.attemptNumber} · submitted {attempt.submittedAt ? formatWhen(attempt.submittedAt) : '—'}
            {attempt.autoSubmitted && ' · submitted automatically when time ran out'}
          </div>
          {attempt.pendingReview > 0 && <Badge variant="warning">{attempt.pendingReview} answer(s) still to be marked</Badge>}
        </CardContent>
      </Card>
      {student && !attempt.revealed && (
        <Alert variant="info">
          {attempt.quiz.showAnswers ? `Correct answers are shown after the quiz closes on ${formatWhen(attempt.quiz.closesAt)}.` : 'Your teacher has chosen not to show the correct answers for this quiz.'}
        </Alert>
      )}
      {attempt.questions.map((q) => (
        <ReviewQuestion
          key={q.id}
          q={q}
          revealed={attempt.revealed}
          gradeValue={grades[q.id]}
          onGrade={attempt.canGrade ? (v) => setGrades((g) => ({ ...g, [q.id]: v })) : undefined}
        />
      ))}
      {attempt.canGrade && shortAnswers.length > 0 && (
        <div className="sticky bottom-0 -mx-4 flex justify-end border-t bg-background/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <Button onClick={saveGrades} loading={saving} disabled={changed.length === 0}>
            <Save /> Save marks
          </Button>
        </div>
      )}
    </div>
  );
}

export default function AttemptPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { attemptId } = use(params);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['quizzes', 'attempt', attemptId], queryFn: () => api.get<AttemptDetail>(`/quiz-attempts/${attemptId}`) });
  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['quizzes'] });
  }, [queryClient]);
  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Attempt not found.'}</Alert>;
  const attempt = query.data;
  const taking = attempt.view === 'student' && attempt.status === 'IN_PROGRESS';
  return (
    <>
      <PageHeader
        title={attempt.quiz.title}
        description={`${attempt.quiz.subjectName} · ${attempt.quiz.className} – ${attempt.quiz.sectionName}${attempt.view === 'staff' ? ` · ${attempt.student.firstName} ${attempt.student.lastName} (${attempt.student.admissionNumber})` : ''}`}
        actions={
          !taking && (
            <Button variant="ghost" asChild>
              <Link href={attempt.view === 'staff' ? `/quizzes/${attempt.quiz.id}?tab=results` : '/quizzes'}>
                <ArrowLeft /> {attempt.view === 'staff' ? 'Results' : 'My quizzes'}
              </Link>
            </Button>
          )
        }
      />
      {taking ? <TakeQuiz key={attempt.id} attempt={attempt} onFinished={refresh} /> : <Review key={`${attempt.id}-${attempt.score}`} attempt={attempt} onChanged={refresh} />}
    </>
  );
}
