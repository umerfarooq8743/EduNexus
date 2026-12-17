'use client';

import { use, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Printer, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { WEEKDAY_LABELS, type Weekday } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, Skeleton, Tabs, TabsList, TabsTrigger } from '@school/ui/display';
import { Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/page-header';
import { TimetableGrid, TimetableStatusBadge, type TimetableDetail, type TimetableLesson } from '@/features/timetable/shared';

function MoveDialog({ timetable, lesson, onClose }: { timetable: TimetableDetail; lesson: TimetableLesson | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const section = timetable.sections.find((s) => s.id === lesson?.sectionId);
  const shift = timetable.shifts.find((s) => s.id === section?.shiftId);
  const [v, setV] = useState({ weekday: '' as Weekday | '', periodId: '' });
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if ((lesson?.id ?? null) !== key) {
    setKey(lesson?.id ?? null);
    if (lesson) setV({ weekday: lesson.weekday, periodId: lesson.periodId });
  }
  const save = async () => {
    if (!lesson) return;
    setBusy(true);
    try {
      await api.patch(`/timetables/${timetable.id}/entries/${lesson.id}`, { weekday: v.weekday, periodId: v.periodId });
      toast.success('Lesson moved');
      await queryClient.invalidateQueries({ queryKey: ['timetable'] });
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not move the lesson.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={lesson !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Move lesson</DialogTitle>
          <DialogDescription>
            {section?.name} · {lesson?.subject.name}
            {lesson?.teacher ? ` · ${lesson.teacher.firstName} ${lesson.teacher.lastName}` : ''}. The move is refused if the section, the teacher or the room is busy then.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="mv-day">Day</Label>
            <NativeSelect id="mv-day" value={v.weekday} onChange={(e) => setV({ ...v, weekday: e.target.value as Weekday })}>
              {(shift?.workingDays ?? []).map((d) => (
                <option key={d} value={d}>
                  {WEEKDAY_LABELS[d]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="mv-period">Period</Label>
            <NativeSelect id="mv-period" value={v.periodId} onChange={(e) => setV({ ...v, periodId: e.target.value })}>
              {(shift?.periods ?? [])
                .filter((p) => p.kind === 'LESSON')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.startTime}–{p.endTime})
                  </option>
                ))}
            </NativeSelect>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.weekday || !v.periodId}>
            Move lesson
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function TimetablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['timetable', 'detail', id], queryFn: () => api.get<TimetableDetail>(`/timetables/${id}`) });
  const [view, setView] = useState<'section' | 'teacher'>('section');
  const [sectionId, setSectionId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [moving, setMoving] = useState<TimetableLesson | null>(null);
  const [confirm, setConfirm] = useState<'publish' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const t = q.data;
  const section = sectionId || t?.sections[0]?.id || '';
  const teacher = teacherId || t?.teachers[0]?.id || '';
  const sectionName = useMemo(() => new Map((t?.sections ?? []).map((s) => [s.id, s.name])), [t]);
  const lessons = useMemo(() => {
    if (!t) return [];
    const list = view === 'section' ? t.entries.filter((e) => e.sectionId === section) : t.entries.filter((e) => e.teacherId === teacher);
    return list.map((e) => ({ ...e, sectionName: sectionName.get(e.sectionId) }));
  }, [t, view, section, teacher, sectionName]);

  const act = async () => {
    if (!confirm || !t) return;
    setBusy(true);
    try {
      if (confirm === 'publish') {
        await api.post(`/timetables/${id}/publish`, {});
        toast.success(`Timetable ${t.number} published`);
        await queryClient.invalidateQueries({ queryKey: ['timetable'] });
      } else {
        await api.delete(`/timetables/${id}`);
        toast.success('Draft timetable deleted');
        await queryClient.invalidateQueries({ queryKey: ['timetable', 'list'] });
        router.push('/timetable');
      }
      setConfirm(null);
    } catch (e) {
      toast.error(errorText(e, 'Could not update the timetable.'));
    } finally {
      setBusy(false);
    }
  };

  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (!t) return <Alert variant="destructive">{errorText(q.error, 'This timetable could not be loaded.')}</Alert>;
  return (
    <>
      <Link href="/timetable" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground print:hidden">
        <ArrowLeft className="size-4" /> Timetables
      </Link>
      <PageHeader
        title={t.name}
        description={`${t.number} · ${t.campus.name} · ${t.academicYear.name} · ${t.lessonCount} lessons`}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <TimetableStatusBadge status={t.status} />
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> Print
            </Button>
            {t.canDelete && (
              <Button variant="ghost" onClick={() => setConfirm('delete')}>
                <Trash2 /> Delete
              </Button>
            )}
            {t.canPublish && (
              <Button onClick={() => setConfirm('publish')}>
                <Send /> Publish
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {t.warnings.length > 0 && (
          <Alert variant="warning" className="print:hidden">
            {t.warnings.join(' ')}
          </Alert>
        )}
        {t.status === 'DRAFT' && t.canEdit && <p className="text-sm text-muted-foreground print:hidden">Select a lesson to move it. Teachers and students see the timetable once it’s published.</p>}
        {t.publishedAt && (
          <p className="text-sm text-muted-foreground">
            Published {formatDateTime(t.publishedAt)}
            {t.publishedBy ? ` by ${t.publishedBy.firstName} ${t.publishedBy.lastName}` : ''}
            {t.archivedAt ? ` · replaced ${formatDateTime(t.archivedAt)}` : ''}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <Tabs value={view} onValueChange={(x) => setView(x as 'section' | 'teacher')}>
            <TabsList>
              <TabsTrigger value="section">By section</TabsTrigger>
              <TabsTrigger value="teacher">By teacher</TabsTrigger>
            </TabsList>
          </Tabs>
          {view === 'section' ? (
            <NativeSelect aria-label="Section" value={section} onChange={(e) => setSectionId(e.target.value)} className="w-56">
              {t.sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          ) : (
            <NativeSelect aria-label="Teacher" value={teacher} onChange={(e) => setTeacherId(e.target.value)} className="w-56">
              {t.teachers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </div>
        <Card>
          <CardContent className="p-3">
            <p className="mb-2 hidden text-base font-semibold print:block">{view === 'section' ? sectionName.get(section) : t.teachers.find((x) => x.id === teacher)?.name}</p>
            <TimetableGrid shifts={t.shifts} lessons={lessons} show={view === 'section' ? 'teacher' : 'section'} onLessonClick={t.canEdit ? setMoving : undefined} />
          </CardContent>
        </Card>
      </div>
      <MoveDialog timetable={t} lesson={moving} onClose={() => setMoving(null)} />
      <Dialog open={confirm !== null} onOpenChange={(o) => !o && !busy && setConfirm(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{confirm === 'publish' ? 'Publish this timetable?' : 'Delete this draft?'}</DialogTitle>
            <DialogDescription>
              {confirm === 'publish'
                ? 'Teachers and students will see it. The currently published timetable for this campus and year is archived, and published lessons can’t be changed.'
                : 'The draft and its lessons are removed.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy}>
              Back
            </Button>
            <Button variant={confirm === 'publish' ? 'default' : 'destructive'} loading={busy} onClick={() => void act()}>
              {confirm === 'publish' ? 'Publish' : 'Delete draft'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
