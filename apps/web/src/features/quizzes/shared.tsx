'use client';

import { CheckCircle2, Circle, Plus, Trash2 } from 'lucide-react';
import {
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  QUIZ_STATUS_LABELS,
  TRUE_FALSE_OPTIONS,
  type QuestionType,
  type QuizAvailability,
  type QuizStatus,
} from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import type { QuestionFields } from './types';

export function QuizStatusBadge({ status }: { status: QuizStatus }) {
  const variant = status === 'PUBLISHED' ? 'info' : status === 'CLOSED' ? 'muted' : 'warning';
  return <Badge variant={variant}>{QUIZ_STATUS_LABELS[status]}</Badge>;
}

export function AvailabilityBadge({ availability }: { availability: QuizAvailability }) {
  if (availability === 'OPEN') return <Badge variant="success">Open now</Badge>;
  if (availability === 'UPCOMING') return <Badge variant="info">Upcoming</Badge>;
  return <Badge variant="muted">Ended</Badge>;
}

/** `datetime-local` value (browser local time) for an ISO instant, and back. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromLocalInput(local: string): string {
  return local ? new Date(local).toISOString() : '';
}

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatScore(score: number | null | undefined, max: number): string {
  const f = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))));
  return score === null || score === undefined ? `—/${f(max)}` : `${f(score)}/${f(max)}`;
}

// ── Question editor ──────────────────────────────────────────────────────────

export interface QuestionDraft {
  type: QuestionType;
  text: string;
  options: { id: string; text: string }[];
  correctOptionIds: string[];
  acceptedAnswers: string;
  marks: string;
  explanation: string;
}

const letters = 'abcdefgh';

export function emptyDraft(type: QuestionType = 'SINGLE_CHOICE'): QuestionDraft {
  return {
    type,
    text: '',
    options: type === 'TRUE_FALSE' ? TRUE_FALSE_OPTIONS.map((o) => ({ ...o })) : [{ id: 'a', text: '' }, { id: 'b', text: '' }],
    correctOptionIds: [],
    acceptedAnswers: '',
    marks: '1',
    explanation: '',
  };
}

export function draftFrom(q: QuestionFields): QuestionDraft {
  return {
    type: q.type,
    text: q.text,
    options: q.options.length ? q.options.map((o) => ({ ...o })) : emptyDraft(q.type).options,
    correctOptionIds: [...q.correctOptionIds],
    acceptedAnswers: q.acceptedAnswers.join('\n'),
    marks: String(q.marks),
    explanation: q.explanation ?? '',
  };
}

/** API payload; the server normalizes fields that don't apply to the type. */
export function draftPayload(d: QuestionDraft) {
  return {
    type: d.type,
    text: d.text,
    options: d.type === 'SHORT_ANSWER' ? [] : d.options,
    correctOptionIds: d.type === 'SHORT_ANSWER' ? [] : d.correctOptionIds,
    acceptedAnswers: d.type === 'SHORT_ANSWER' ? d.acceptedAnswers.split('\n').map((a) => a.trim()).filter(Boolean) : [],
    marks: d.marks,
    explanation: d.explanation.trim() || null,
  };
}

export function QuestionEditor({ value, onChange, idPrefix = 'qe' }: { value: QuestionDraft; onChange: (d: QuestionDraft) => void; idPrefix?: string }) {
  const set = (patch: Partial<QuestionDraft>) => onChange({ ...value, ...patch });
  const isChoice = value.type === 'SINGLE_CHOICE' || value.type === 'MULTIPLE_CHOICE';
  const toggleCorrect = (id: string) => {
    if (value.type === 'MULTIPLE_CHOICE') {
      set({ correctOptionIds: value.correctOptionIds.includes(id) ? value.correctOptionIds.filter((x) => x !== id) : [...value.correctOptionIds, id] });
    } else set({ correctOptionIds: [id] });
  };
  const changeType = (type: QuestionType) => {
    const next = emptyDraft(type);
    onChange({
      ...value,
      type,
      options: type === 'TRUE_FALSE' ? next.options : isChoice ? value.options : next.options,
      correctOptionIds: type === value.type || (isChoice && (type === 'SINGLE_CHOICE' || type === 'MULTIPLE_CHOICE')) ? value.correctOptionIds.slice(0, type === 'SINGLE_CHOICE' ? 1 : 8) : [],
    });
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor={`${idPrefix}-type`}>Question type</Label>
          <NativeSelect id={`${idPrefix}-type`} value={value.type} onChange={(e) => changeType(e.target.value as QuestionType)}>
            {QUESTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {QUESTION_TYPE_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-marks`}>Marks</Label>
          <Input id={`${idPrefix}-marks`} type="number" min={0.25} step="0.25" value={value.marks} onChange={(e) => set({ marks: e.target.value })} />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${idPrefix}-text`}>Question</Label>
        <Textarea id={`${idPrefix}-text`} rows={3} value={value.text} onChange={(e) => set({ text: e.target.value })} />
      </div>

      {isChoice && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">
            Options <span className="font-normal text-muted-foreground">— tick the {value.type === 'MULTIPLE_CHOICE' ? 'correct options' : 'correct option'}</span>
          </legend>
          {value.options.map((o, i) => (
            <div key={o.id} className="flex items-center gap-2">
              <Checkbox aria-label={`Option ${i + 1} is correct`} checked={value.correctOptionIds.includes(o.id)} onCheckedChange={() => toggleCorrect(o.id)} />
              <Input
                aria-label={`Option ${i + 1}`}
                value={o.text}
                onChange={(e) => set({ options: value.options.map((x) => (x.id === o.id ? { ...x, text: e.target.value } : x)) })}
              />
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove option ${i + 1}`}
                disabled={value.options.length <= 2}
                onClick={() => set({ options: value.options.filter((x) => x.id !== o.id), correctOptionIds: value.correctOptionIds.filter((x) => x !== o.id) })}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          {value.options.length < 8 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => set({ options: [...value.options, { id: letters.split('').find((l) => !value.options.some((o) => o.id === l))!, text: '' }] })}
            >
              <Plus /> Add option
            </Button>
          )}
        </fieldset>
      )}

      {value.type === 'TRUE_FALSE' && (
        <div className="space-y-1.5">
          <Label>Correct answer</Label>
          <div className="flex gap-2">
            {TRUE_FALSE_OPTIONS.map((o) => (
              <Button key={o.id} type="button" variant={value.correctOptionIds[0] === o.id ? 'default' : 'outline'} onClick={() => set({ correctOptionIds: [o.id] })}>
                {o.text}
              </Button>
            ))}
          </div>
        </div>
      )}

      {value.type === 'SHORT_ANSWER' && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-accepted`}>Accepted answers</Label>
          <Textarea
            id={`${idPrefix}-accepted`}
            rows={2}
            value={value.acceptedAnswers}
            onChange={(e) => set({ acceptedAnswers: e.target.value })}
            placeholder="One per line. Leave empty to mark every answer yourself."
          />
          <p className="text-xs text-muted-foreground">Matching ignores capital letters, extra spaces and a trailing full stop. Answers that don&apos;t match can still be marked by hand.</p>
        </div>
      )}

      <div className="grid gap-1.5">
        <Label htmlFor={`${idPrefix}-explanation`}>Explanation (optional)</Label>
        <Textarea id={`${idPrefix}-explanation`} rows={2} value={value.explanation} onChange={(e) => set({ explanation: e.target.value })} placeholder="Shown to students with the answers after the quiz ends" />
      </div>
    </div>
  );
}

/** Read-only question with the answer key (staff views). */
export function QuestionKey({ q, number }: { q: QuestionFields; number: number }) {
  return (
    <div className="space-y-2">
      <p className="font-medium">
        <span className="mr-2 text-muted-foreground">{number}.</span>
        {q.text}
      </p>
      {q.type === 'SHORT_ANSWER' ? (
        <p className="text-sm text-muted-foreground">
          {q.acceptedAnswers.length ? (
            <>
              Accepted: <span className="text-foreground">{q.acceptedAnswers.join(' · ')}</span>
            </>
          ) : (
            'Marked by the teacher'
          )}
        </p>
      ) : (
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {q.options.map((o) => {
            const correct = q.correctOptionIds.includes(o.id);
            return (
              <li key={o.id} className={cn('flex items-center gap-2', correct && 'font-medium text-teal-700 dark:text-teal-400')}>
                {correct ? <CheckCircle2 className="size-4 shrink-0" aria-label="Correct" /> : <Circle className="size-4 shrink-0 text-muted-foreground" />}
                {o.text}
              </li>
            );
          })}
        </ul>
      )}
      {q.explanation && <p className="text-xs text-muted-foreground">Explanation: {q.explanation}</p>}
    </div>
  );
}
