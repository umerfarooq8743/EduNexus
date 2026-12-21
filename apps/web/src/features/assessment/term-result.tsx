'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { TERM_RESULT_STATUS_LABELS, weightsProblem, type TermResultStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText, type Paginated } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { useAcademicOptions } from '@/features/students/shared';
import type { ExamRow, TermResultRecord } from './types';

export function TermStatusBadge({ status }: { status: TermResultStatus }) {
  return <Badge variant={status === 'PUBLISHED' ? 'success' : 'muted'}>{TERM_RESULT_STATUS_LABELS[status]}</Badge>;
}

/** Create a term result, or change the exams and weights of a draft. */
export function TermResultDialog({ term, onClose, onSaved }: { term?: TermResultRecord; onClose: () => void; onSaved?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('exams:create');
  const options = useAcademicOptions(true);
  const [v, setV] = useState({
    name: term?.name ?? '',
    campusId: term?.campusId ?? preferred,
    academicYearId: term?.academicYearId ?? '',
    academicSessionId: term?.academicSessionId ?? '',
    gradingScaleId: term?.gradingScaleId ?? '',
  });
  const [weights, setWeights] = useState<Record<string, string>>(() => Object.fromEntries((term?.exams ?? []).map((e) => [e.exam.id, String(e.weight)])));
  const [busy, setBusy] = useState(false);
  const yearId = v.academicYearId || (options.data?.academicYears.find((y) => y.isCurrent)?.id ?? '');
  const scales = useQuery({
    queryKey: ['master-data', 'grading-scales', 'active'],
    queryFn: () => api.get<Paginated<{ id: string; name: string; isDefault: boolean; isActive: boolean }>>('/master-data/grading-scales', { pageSize: 100 }),
  });
  const sessions = useQuery({
    queryKey: ['master-data', 'academic-sessions', 'all'],
    queryFn: () => api.get<Paginated<{ id: string; name: string; academicYearId: string; isActive: boolean }>>('/master-data/academic-sessions', { pageSize: 100 }),
  });
  const exams = useQuery({
    queryKey: ['exams', 'for-term', v.campusId, yearId],
    queryFn: () => api.get<Paginated<ExamRow>>('/exams', { campusId: v.campusId, academicYearId: yearId, pageSize: 100, sortBy: 'startDate', sortOrder: 'asc' }),
    enabled: !!v.campusId && !!yearId,
  });
  const activeScales = (scales.data?.items ?? []).filter((s) => s.isActive || s.id === term?.gradingScaleId);
  const scaleId = v.gradingScaleId || (activeScales.find((s) => s.isDefault)?.id ?? '');
  const chosen = Object.entries(weights);
  const problem = chosen.length < 2 ? 'Choose at least two exams.' : weightsProblem(chosen.map(([, w]) => Number(w) || 0));
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: v.name, academicSessionId: v.academicSessionId || null, gradingScaleId: scaleId, exams: chosen.map(([examId, weight]) => ({ examId, weight })) };
      const saved = term ? await api.put<TermResultRecord>(`/term-results/${term.id}`, body) : await api.post<TermResultRecord>('/term-results', { ...body, campusId: v.campusId, academicYearId: yearId });
      toast.success(term ? 'Term result updated' : 'Term result created');
      await queryClient.invalidateQueries({ queryKey: ['term-results'] });
      onClose();
      onSaved?.(saved.id);
    } catch (e) {
      toast.error(errorText(e, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{term ? 'Edit term result' : 'New term result'}</DialogTitle>
          <DialogDescription>Choose the exams and how much each one counts. The weights must add up to 100%.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="tr-name">Name</Label>
            <Input id="tr-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Annual result" />
          </div>
          {!term && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="tr-campus">Campus</Label>
                <NativeSelect id="tr-campus" value={v.campusId} onChange={(e) => (setV({ ...v, campusId: e.target.value }), setWeights({}))}>
                  {allowed.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="tr-year">Academic year</Label>
                <NativeSelect id="tr-year" value={yearId} onChange={(e) => (setV({ ...v, academicYearId: e.target.value, academicSessionId: '' }), setWeights({}))}>
                  {(options.data?.academicYears ?? []).map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                      {y.isCurrent ? ' (current)' : ''}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="tr-session">Term (optional)</Label>
            <NativeSelect id="tr-session" value={v.academicSessionId} onChange={(e) => setV({ ...v, academicSessionId: e.target.value })}>
              <option value="">Whole year</option>
              {(sessions.data?.items ?? [])
                .filter((s) => s.academicYearId === yearId && (s.isActive || s.id === v.academicSessionId))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="tr-scale">Grading scale</Label>
            <NativeSelect id="tr-scale" value={scaleId} onChange={(e) => setV({ ...v, gradingScaleId: e.target.value })}>
              <option value="">Choose a grading scale</option>
              {activeScales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Exams and weights</legend>
          {exams.data?.items.length === 0 && <p className="text-sm text-muted-foreground">This campus has no exams in this year yet.</p>}
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {(exams.data?.items ?? []).map((e) => {
              const on = e.id in weights;
              return (
                <div key={e.id} className="flex items-center gap-3 rounded-md border px-3 py-2">
                  <Checkbox
                    aria-label={`Include ${e.name}`}
                    checked={on}
                    onCheckedChange={(c) => setWeights((prev) => (c === true ? { ...prev, [e.id]: '' } : Object.fromEntries(Object.entries(prev).filter(([k]) => k !== e.id))))}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{e.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(e.startDate)}
                      {e.status !== 'PUBLISHED' && ' · results not published yet'}
                    </p>
                  </div>
                  {on && (
                    <span className="flex items-center gap-1 text-sm">
                      <Input aria-label={`Weight of ${e.name}`} inputMode="decimal" className="h-8 w-20 text-right" value={weights[e.id]} onChange={(x) => setWeights({ ...weights, [e.id]: x.target.value })} />%
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {chosen.length > 0 && problem && <p className="text-sm text-destructive">{problem}</p>}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!v.name.trim() || !scaleId || !!problem}>
            {term ? 'Save' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
