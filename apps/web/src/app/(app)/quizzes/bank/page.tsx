'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { QUESTION_DIFFICULTIES, QUESTION_DIFFICULTY_LABELS, QUESTION_TYPES, QUESTION_TYPE_LABELS, type QuestionDifficulty } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api } from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import type { AssignmentOptions } from '@/features/assessment/types';
import { useAcademicOptions } from '@/features/students/shared';
import { draftFrom, draftPayload, emptyDraft, QuestionEditor, type QuestionDraft } from '@/features/quizzes/shared';
import type { BankItem } from '@/features/quizzes/types';

/** Subjects the viewer may write questions for, per campus (same rule as the API). */
function useBankSubjects(enabled: boolean) {
  const options = useQuery({ queryKey: ['quizzes', 'options'], queryFn: () => api.get<AssignmentOptions>('/quizzes/options'), enabled });
  return (campusId: string) => {
    const map = new Map<string, { id: string; name: string }>();
    for (const item of options.data?.items ?? []) if (item.campusId === campusId) for (const s of item.subjects) map.set(s.id, s);
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  };
}

const DIFFICULTY_VARIANT: Record<QuestionDifficulty, 'success' | 'warning' | 'destructive'> = { EASY: 'success', MEDIUM: 'warning', HARD: 'destructive' };

function BankDialog({ item, open, onOpenChange }: { item: BankItem | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('quizzes:create');
  const subjectsAt = useBankSubjects(open);
  const academic = useAcademicOptions(open);
  const [meta, setMeta] = useState({ campusId: '', subjectId: '', classId: '', difficulty: 'MEDIUM' as QuestionDifficulty });
  const [draft, setDraft] = useState<QuestionDraft>(emptyDraft());
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const formKey = `${open}-${item?.id ?? 'new'}`;
  if (formKey !== key) {
    setKey(formKey);
    setMeta(
      item
        ? { campusId: item.campusId, subjectId: item.subjectId, classId: item.classId ?? '', difficulty: item.difficulty }
        : { campusId: preferred, subjectId: '', classId: '', difficulty: 'MEDIUM' },
    );
    setDraft(item ? draftFrom(item) : emptyDraft());
  }
  const subjects = subjectsAt(meta.campusId);
  const save = async () => {
    setSaving(true);
    try {
      const body = { ...draftPayload(draft), subjectId: meta.subjectId, classId: meta.classId || null, difficulty: meta.difficulty };
      if (item) await api.patch(`/question-bank/${item.id}`, body);
      else await api.post('/question-bank', { ...body, campusId: meta.campusId });
      toast.success(item ? 'Question updated' : 'Question added to the bank');
      await queryClient.invalidateQueries({ queryKey: ['question-bank'] });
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
          <DialogTitle>{item ? 'Edit question' : 'New bank question'}</DialogTitle>
          <DialogDescription>Quizzes copy bank questions, so editing here never changes a quiz that already uses it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {!item && allowed.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="bk-campus">Campus</Label>
              <NativeSelect id="bk-campus" value={meta.campusId} onChange={(e) => setMeta({ ...meta, campusId: e.target.value, subjectId: '', classId: '' })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="bk-subject">Subject</Label>
            <NativeSelect id="bk-subject" value={meta.subjectId} onChange={(e) => setMeta({ ...meta, subjectId: e.target.value })}>
              <option value="">Choose a subject</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="bk-class">Class</Label>
            <NativeSelect id="bk-class" value={meta.classId} onChange={(e) => setMeta({ ...meta, classId: e.target.value })}>
              <option value="">Any class</option>
              {academic.data?.classes
                .filter((c) => c.campusId === meta.campusId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="bk-difficulty">Difficulty</Label>
            <NativeSelect id="bk-difficulty" value={meta.difficulty} onChange={(e) => setMeta({ ...meta, difficulty: e.target.value as QuestionDifficulty })}>
              {QUESTION_DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {QUESTION_DIFFICULTY_LABELS[d]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <QuestionEditor value={draft} onChange={setDraft} idPrefix="bk" />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!meta.subjectId || !draft.text.trim()}>
            {item ? 'Save' : 'Add to bank'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function QuestionBankPage() {
  const queryClient = useQueryClient();
  const [type, setType] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [editing, setEditing] = useState<BankItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<BankItem | null>(null);
  const columns = useMemo<AppColumnDef<BankItem>[]>(
    () => [
      {
        id: 'text',
        header: 'Question',
        cell: (c) => (
          <div className="max-w-xl">
            <p className="line-clamp-2 font-medium">{c.row.original.text}</p>
            <p className="text-xs text-muted-foreground">
              {QUESTION_TYPE_LABELS[c.row.original.type]} · {c.row.original.marks} mark{c.row.original.marks === 1 ? '' : 's'} · {c.row.original.createdBy.firstName} {c.row.original.createdBy.lastName}
            </p>
          </div>
        ),
      },
      { id: 'subject', header: 'Subject', cell: (c) => c.row.original.subject.name },
      { id: 'class', header: 'Class', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.schoolClass?.name ?? 'Any' },
      {
        id: 'difficulty',
        header: 'Difficulty',
        meta: { sortField: 'difficulty' },
        cell: (c) => <Badge variant={DIFFICULTY_VARIANT[c.row.original.difficulty]}>{QUESTION_DIFFICULTY_LABELS[c.row.original.difficulty]}</Badge>,
      },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          c.row.original.canManage && (
            <div className="flex justify-end gap-1">
              <Button size="icon-sm" variant="ghost" aria-label="Edit question" onClick={() => setEditing(c.row.original)}>
                <Pencil />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label="Remove question" onClick={() => setRemoving(c.row.original)}>
                <Trash2 />
              </Button>
            </div>
          ),
      },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Question bank"
        description="Reusable questions per subject. Add them to any quiz for that subject."
        actions={
          <div className="flex gap-2">
            <Button variant="ghost" asChild>
              <Link href="/quizzes">
                <ArrowLeft /> Quizzes
              </Link>
            </Button>
            <Button onClick={() => setAdding(true)}>
              <Plus /> New question
            </Button>
          </div>
        }
      />
      <DataTable
        endpoint="/question-bank"
        queryKey={['question-bank', 'list']}
        columns={columns}
        params={{ type: type || undefined, difficulty: difficulty || undefined }}
        searchPlaceholder="Search questions…"
        emptyTitle="The bank is empty"
        emptyDescription="Write questions once and reuse them across quizzes."
        toolbar={
          <>
            <NativeSelect aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="w-44">
              <option value="">All types</option>
              {QUESTION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {QUESTION_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)} className="w-36">
              <option value="">Any difficulty</option>
              {QUESTION_DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {QUESTION_DIFFICULTY_LABELS[d]}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
      <BankDialog item={editing} open={adding || editing !== null} onOpenChange={(o) => !o && (setAdding(false), setEditing(null))} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this question?"
        description="It disappears from the bank. Quizzes that already use it keep their copy."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          try {
            await api.delete(`/question-bank/${removing!.id}`);
            toast.success('Question removed');
            setRemoving(null);
            await queryClient.invalidateQueries({ queryKey: ['question-bank'] });
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not remove the question.');
          }
        }}
      />
    </>
  );
}
