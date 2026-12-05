'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Plus, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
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
import { Checkbox, Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useCanAt } from '@/features/admissions/dialogs';
import { SectionSelect, useAcademicOptions } from '@/features/students/shared';

interface SubjectOption {
  id: string;
  name: string;
  code: string;
  type: string;
  color: string | null;
}
interface ClassSubjectRow {
  id: string;
  classId: string;
  campusId: string;
  periodsPerWeek: number;
  isOptional: boolean;
  schoolClass: { name: string; gradeLevel: number };
  subject: SubjectOption;
}
interface TeacherOption {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
}
interface AssignmentRow {
  id: string;
  isClassTeacher: boolean;
  campusId: string;
  academicYear: { id: string; name: string };
  section: { id: string; name: string; schoolClass: { id: string; name: string } };
  subject: { id: string; name: string; code: string } | null;
  teacher: TeacherOption;
  createdAt: string;
}

const SUBJECT_TYPE_LABELS: Record<string, string> = { CORE: 'Core', ELECTIVE: 'Elective', PRACTICAL: 'Practical', EXTRA_CURRICULAR: 'Co-curricular' };

function useSubjects() {
  return useQuery({ queryKey: ['academics', 'subjects'], queryFn: () => api.get<SubjectOption[]>('/academics/subjects'), staleTime: 5 * 60_000 });
}

function Curriculum() {
  const options = useAcademicOptions();
  const subjects = useSubjects();
  const canAt = useCanAt();
  const queryClient = useQueryClient();
  const [classId, setClassId] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [periods, setPeriods] = useState('5');
  const [optional, setOptional] = useState(false);
  const [remove, setRemove] = useState<ClassSubjectRow | null>(null);

  useEffect(() => {
    if (!classId && options.data?.classes[0]) setClassId(options.data.classes[0].id);
  }, [options.data, classId]);
  const schoolClass = options.data?.classes.find((c) => c.id === classId);
  const rows = useQuery({
    queryKey: ['academics', 'class-subjects', classId],
    queryFn: () => api.get<ClassSubjectRow[]>('/academics/class-subjects', { classId }),
    enabled: !!classId,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['academics', 'class-subjects'] });
  const add = useMutation({
    mutationFn: () => api.post('/academics/class-subjects', { classId, subjectId: newSubject, periodsPerWeek: Number(periods), isOptional: optional }),
    onSuccess: async () => {
      toast.success('Subject added to the curriculum');
      setNewSubject('');
      setOptional(false);
      await refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; periodsPerWeek?: number; isOptional?: boolean }) =>
      api.patch(`/academics/class-subjects/${v.id}`, { periodsPerWeek: v.periodsPerWeek, isOptional: v.isOptional }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const canCreate = !!schoolClass && canAt(schoolClass.campusId, 'academics:create');
  const canEdit = !!schoolClass && canAt(schoolClass.campusId, 'academics:edit');
  const canDelete = !!schoolClass && canAt(schoolClass.campusId, 'academics:delete');
  const taken = new Set(rows.data?.map((r) => r.subject.id));
  const totalPeriods = rows.data?.reduce((a, r) => a + r.periodsPerWeek, 0) ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="cur-class">Class</Label>
          <NativeSelect id="cur-class" value={classId} onChange={(e) => setClassId(e.target.value)} className="w-60">
            {options.data?.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {options.data && new Set(options.data.classes.map((x) => x.campusId)).size > 1
                  ? ` · ${options.data.sections.find((s) => s.campusId === c.campusId)?.campusCode ?? ''}`
                  : ''}
              </option>
            ))}
          </NativeSelect>
        </div>
        {rows.data && (
          <p className="pb-2 text-sm text-muted-foreground">
            {rows.data.length} subjects · <span className="font-medium text-foreground">{totalPeriods}</span> periods per week
          </p>
        )}
      </div>
      {options.data && options.data.classes.length === 0 && <EmptyState icon={BookOpen} title="No classes" description="Create classes under Master data first." />}
      {rows.isLoading && <Skeleton className="h-64" />}
      {rows.data && (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead className="hidden sm:table-cell">Type</TableHead>
                  <TableHead className="w-36">Periods / week</TableHead>
                  <TableHead className="w-28">Optional</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.data.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No subjects in this class&apos;s curriculum yet.
                    </TableCell>
                  </TableRow>
                )}
                {rows.data.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className="size-2.5 rounded-full" style={{ backgroundColor: r.subject.color ?? 'var(--muted-foreground)' }} aria-hidden />
                        <span className="font-medium">{r.subject.name}</span>
                        <span className="text-xs text-muted-foreground">{r.subject.code}</span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">{SUBJECT_TYPE_LABELS[r.subject.type] ?? r.subject.type}</TableCell>
                    <TableCell>
                      {canEdit ? (
                        <Input
                          type="number"
                          min={0}
                          max={60}
                          defaultValue={r.periodsPerWeek}
                          aria-label={`Periods per week for ${r.subject.name}`}
                          className="h-8 w-20"
                          onBlur={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isInteger(v) && v >= 0 && v <= 60 && v !== r.periodsPerWeek) update.mutate({ id: r.id, periodsPerWeek: v });
                          }}
                        />
                      ) : (
                        r.periodsPerWeek
                      )}
                    </TableCell>
                    <TableCell>
                      {canEdit ? (
                        <Checkbox
                          checked={r.isOptional}
                          aria-label={`${r.subject.name} is optional`}
                          onCheckedChange={(v) => update.mutate({ id: r.id, isOptional: v === true })}
                        />
                      ) : r.isOptional ? (
                        'Yes'
                      ) : (
                        'No'
                      )}
                    </TableCell>
                    <TableCell>
                      {canDelete && (
                        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${r.subject.name}`} onClick={() => setRemove(r)}>
                          <Trash2 />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {canCreate && subjects.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add a subject</CardTitle>
            <CardDescription>Subjects come from Master data. Periods per week feed the timetable.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="cs-subject">Subject</Label>
              <NativeSelect id="cs-subject" value={newSubject} onChange={(e) => setNewSubject(e.target.value)} className="w-60">
                <option value="">Choose a subject</option>
                {subjects.data
                  .filter((s) => !taken.has(s.id))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cs-periods">Periods / week</Label>
              <Input id="cs-periods" type="number" min={0} max={60} value={periods} onChange={(e) => setPeriods(e.target.value)} className="w-24" />
            </div>
            <div className="flex items-center gap-2 pb-2">
              <Checkbox id="cs-optional" checked={optional} onCheckedChange={(v) => setOptional(v === true)} />
              <Label htmlFor="cs-optional" className="font-normal">
                Optional
              </Label>
            </div>
            <Button onClick={() => add.mutate()} loading={add.isPending} disabled={!newSubject}>
              <Plus /> Add
            </Button>
          </CardContent>
        </Card>
      )}
      <ConfirmDialog
        open={remove !== null}
        onOpenChange={(o) => !o && setRemove(null)}
        title="Remove subject?"
        description={`${remove?.subject.name ?? ''} will be removed from ${remove?.schoolClass.name ?? ''}. Subjects with teacher assignments cannot be removed.`}
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          try {
            await api.delete(`/academics/class-subjects/${remove!.id}`);
            toast.success('Subject removed');
            setRemove(null);
            await refresh();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not remove the subject.');
          }
        }}
      />
    </div>
  );
}

function AssignmentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const options = useAcademicOptions(open);
  const canAt = useCanAt();
  const queryClient = useQueryClient();
  const [yearId, setYearId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [isClassTeacher, setIsClassTeacher] = useState(false);
  const [subjectId, setSubjectId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const section = options.data?.sections.find((s) => s.id === sectionId);
  const writable = useMemo(
    () => (options.data ? { ...options.data, sections: options.data.sections.filter((s) => canAt(s.campusId, 'academics:create')) } : undefined),
    [options.data, canAt],
  );
  useEffect(() => {
    if (open) {
      setYearId(options.data?.academicYears.find((y) => y.isCurrent)?.id ?? '');
      setSectionId('');
      setIsClassTeacher(false);
      setSubjectId('');
      setTeacherId('');
    }
  }, [open, options.data]);
  const curriculum = useQuery({
    queryKey: ['academics', 'class-subjects', section?.classId],
    queryFn: () => api.get<ClassSubjectRow[]>('/academics/class-subjects', { classId: section!.classId }),
    enabled: !!section,
  });
  const teachers = useQuery({ queryKey: ['academics', 'teachers'], queryFn: () => api.get<TeacherOption[]>('/academics/teachers'), enabled: open });
  const save = useMutation({
    mutationFn: () => api.post('/academics/teaching-assignments', { academicYearId: yearId, sectionId, subjectId: subjectId || null, teacherId, isClassTeacher }),
    onSuccess: async () => {
      toast.success('Teacher assigned');
      await queryClient.invalidateQueries({ queryKey: ['academics'] });
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  const valid = yearId && sectionId && teacherId && (isClassTeacher || subjectId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Assign a teacher</DialogTitle>
          <DialogDescription>Teachers only see the students and attendance of sections they are assigned to.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="ta-year">Academic year</Label>
            <NativeSelect id="ta-year" value={yearId} onChange={(e) => setYearId(e.target.value)}>
              <option value="">Choose a year</option>
              {options.data?.academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                  {y.isCurrent ? ' (current)' : ''}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ta-section">Section</Label>
            <SectionSelect
              id="ta-section"
              options={writable}
              value={sectionId}
              onChange={(v) => {
                setSectionId(v);
                setSubjectId('');
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="ta-ct" checked={isClassTeacher} onCheckedChange={(v) => setIsClassTeacher(v === true)} />
            <Label htmlFor="ta-ct" className="font-normal">
              Class teacher of this section (one per section)
            </Label>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ta-subject">Subject{isClassTeacher ? ' (optional)' : ''}</Label>
            <NativeSelect id="ta-subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} disabled={!section}>
              <option value="">{isClassTeacher ? 'No subject' : 'Choose a subject'}</option>
              {curriculum.data?.map((cs) => (
                <option key={cs.subject.id} value={cs.subject.id}>
                  {cs.subject.name} ({cs.periodsPerWeek}/week)
                </option>
              ))}
            </NativeSelect>
            {section && curriculum.data?.length === 0 && <p className="text-xs text-destructive">This class has no curriculum yet. Add subjects on the Curriculum tab.</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ta-teacher">Teacher</Label>
            <NativeSelect id="ta-teacher" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">Choose a teacher</option>
              {teachers.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.firstName} {t.lastName} · {t.email}
                </option>
              ))}
            </NativeSelect>
            {teachers.data?.length === 0 && <p className="text-xs text-muted-foreground">No users hold a teacher role yet. Assign one under Users.</p>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!valid}>
            Assign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Assignments() {
  const options = useAcademicOptions();
  const canAt = useCanAt();
  const { canAny } = useSession();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [classId, setClassId] = useState('');
  const [yearId, setYearId] = useState('');
  const [remove, setRemove] = useState<AssignmentRow | null>(null);
  const columns = useMemo<AppColumnDef<AssignmentRow>[]>(
    () => [
      {
        id: 'section',
        header: 'Section',
        cell: (c) => (
          <span className="font-medium">
            {c.row.original.section.schoolClass.name} – {c.row.original.section.name}
          </span>
        ),
      },
      {
        id: 'subject',
        header: 'Responsibility',
        cell: (c) => (
          <div className="flex flex-wrap items-center gap-1.5">
            {c.row.original.isClassTeacher && <Badge variant="violet">Class teacher</Badge>}
            {c.row.original.subject && <span>{c.row.original.subject.name}</span>}
          </div>
        ),
      },
      {
        id: 'teacher',
        header: 'Teacher',
        cell: (c) => (
          <div>
            <p>
              {c.row.original.teacher.firstName} {c.row.original.teacher.lastName}
            </p>
            <p className="text-xs text-muted-foreground">{c.row.original.teacher.email}</p>
          </div>
        ),
      },
      { id: 'year', header: 'Year', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.academicYear.name },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canAt(c.row.original.campusId, 'academics:delete') ? (
            <Button size="icon-sm" variant="ghost" aria-label="Remove assignment" onClick={() => setRemove(c.row.original)}>
              <Trash2 />
            </Button>
          ) : null,
      },
    ],
    [canAt],
  );
  return (
    <>
      <DataTable
        endpoint="/academics/teaching-assignments"
        queryKey={['academics', 'teaching-assignments']}
        columns={columns}
        params={{ classId: classId || undefined, academicYearId: yearId || undefined }}
        searchPlaceholder="Search teacher or subject…"
        emptyTitle="No teacher assignments"
        emptyDescription="Assign teachers to sections so they can mark attendance and see their students."
        toolbar={
          <>
            <NativeSelect aria-label="Academic year" value={yearId} onChange={(e) => setYearId(e.target.value)} className="w-40">
              <option value="">All years</option>
              {options.data?.academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Class" value={classId} onChange={(e) => setClassId(e.target.value)} className="w-40">
              <option value="">All classes</option>
              {options.data?.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
            {canAny('academics:create') && (
              <Button onClick={() => setOpen(true)}>
                <UserPlus /> Assign teacher
              </Button>
            )}
          </>
        }
      />
      <AssignmentDialog open={open} onOpenChange={setOpen} />
      <ConfirmDialog
        open={remove !== null}
        onOpenChange={(o) => !o && setRemove(null)}
        title="Remove assignment?"
        description={
          remove
            ? `${remove.teacher.firstName} ${remove.teacher.lastName} will lose access to ${remove.section.schoolClass.name} – ${remove.section.name}${remove.subject ? ` for ${remove.subject.name}` : ''}.`
            : ''
        }
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          try {
            await api.delete(`/academics/teaching-assignments/${remove!.id}`);
            toast.success('Assignment removed');
            setRemove(null);
            await queryClient.invalidateQueries({ queryKey: ['academics'] });
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not remove the assignment.');
          }
        }}
      />
    </>
  );
}

function AcademicsInner() {
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab') ?? 'curriculum';
  return (
    <>
      <PageHeader title="Academics" description="Class curriculum (subjects and weekly periods) and teacher assignments per section." />
      <Alert className="mb-4">
        Timetable generation (constraint solver) is planned for a later phase. The curriculum and assignments here are its inputs.
      </Alert>
      <Tabs value={tab} onValueChange={(t) => router.replace(`/academics?tab=${t}`)}>
        <TabsList>
          <TabsTrigger value="curriculum">Curriculum</TabsTrigger>
          <TabsTrigger value="assignments">Teacher assignments</TabsTrigger>
        </TabsList>
        <TabsContent value="curriculum">
          <Curriculum />
        </TabsContent>
        <TabsContent value="assignments">
          <Assignments />
        </TabsContent>
      </Tabs>
    </>
  );
}

export default function AcademicsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <AcademicsInner />
    </Suspense>
  );
}
