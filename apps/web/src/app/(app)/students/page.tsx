'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileUp, UserPlus, Users } from 'lucide-react';
import { GENDER_LABELS, GUARDIAN_RELATIONSHIP_LABELS, STUDENT_STATUSES, STUDENT_STATUS_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Avatar, AvatarFallback } from '@school/ui/display';
import { NativeSelect } from '@school/ui/form-controls';
import { initials } from '@school/ui/lib/utils';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { SectionSelect, StudentStatusBadge, useAcademicOptions } from '@/features/students/shared';
import type { StudentRow } from '@/features/students/types';

export default function StudentsPage() {
  const router = useRouter();
  const { can } = useSession();
  const options = useAcademicOptions();
  const [status, setStatus] = useState('ACTIVE');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [gender, setGender] = useState('');

  const columns = useMemo<AppColumnDef<StudentRow>[]>(
    () => [
      {
        id: 'firstName',
        header: 'Student',
        meta: { sortField: 'firstName', label: 'Student' },
        cell: (c) => {
          const s = c.row.original;
          return (
            <div className="flex items-center gap-3">
              <Avatar>
                <AvatarFallback>{initials(s.firstName, s.lastName)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {s.firstName} {s.lastName}
                </p>
                <p className="truncate text-xs text-muted-foreground">{s.admissionNumber}</p>
              </div>
            </div>
          );
        },
      },
      {
        id: 'placement',
        header: 'Class',
        meta: { label: 'Class' },
        cell: (c) => {
          const e = c.row.original.currentEnrollment;
          if (!e) return <span className="text-muted-foreground">Not enrolled</span>;
          return (
            <div>
              <p className="font-medium">
                {e.schoolClass.name} – {e.section.name}
              </p>
              <p className="text-xs text-muted-foreground">
                {e.rollNumber ? `Roll no. ${e.rollNumber} · ` : ''}
                {e.academicYear.name}
              </p>
            </div>
          );
        },
      },
      {
        id: 'campus',
        header: 'Campus',
        meta: { label: 'Campus' },
        cell: (c) => <span className="text-muted-foreground">{c.row.original.campus.name}</span>,
      },
      {
        id: 'guardian',
        header: 'Primary guardian',
        meta: { label: 'Primary guardian' },
        cell: (c) => {
          const g = c.row.original.primaryGuardian;
          if (!g) return <span className="text-muted-foreground">—</span>;
          return (
            <div className="min-w-0">
              <p className="truncate">
                {g.guardian.firstName} {g.guardian.lastName}{' '}
                <span className="text-xs text-muted-foreground">({GUARDIAN_RELATIONSHIP_LABELS[g.relationship]})</span>
              </p>
              <p className="truncate text-xs text-muted-foreground">{g.guardian.phone}</p>
            </div>
          );
        },
      },
      {
        id: 'gender',
        header: 'Gender',
        meta: { label: 'Gender' },
        cell: (c) => GENDER_LABELS[c.row.original.gender],
      },
      {
        id: 'status',
        header: 'Status',
        meta: { sortField: 'status', label: 'Status' },
        cell: (c) => <StudentStatusBadge status={c.row.original.status} />,
      },
    ],
    [],
  );

  const classes = options.data?.classes ?? [];
  const multiCampus = new Set(classes.map((c) => c.campusId)).size > 1;

  return (
    <>
      <PageHeader
        title="Students"
        description="Every student you can access, with their current class, guardians and status."
        actions={
          <>
            {can('students:import') && (
              <Button variant="outline" asChild>
                <Link href="/students/import">
                  <FileUp /> Import
                </Link>
              </Button>
            )}
            {can('students:create') && (
              <Button asChild>
                <Link href="/students/new">
                  <UserPlus /> Register student
                </Link>
              </Button>
            )}
          </>
        }
      />
      <DataTable<StudentRow>
        endpoint="/students"
        queryKey={['students', 'list']}
        columns={columns}
        params={{
          status: status || undefined,
          classId: classId || undefined,
          sectionId: sectionId || undefined,
          gender: gender || undefined,
        }}
        searchPlaceholder="Search name, admission no. or guardian phone…"
        onRowClick={(s) => router.push(`/students/${s.id}`)}
        emptyTitle="No students found"
        emptyDescription="Try another filter, or register a student to get started."
        toolbar={
          <>
            <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-8 w-auto text-xs">
              <option value="">Any status</option>
              {STUDENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STUDENT_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            {classes.length > 0 && (
              <NativeSelect
                aria-label="Class"
                value={classId}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setSectionId('');
                }}
                className="h-8 w-auto text-xs"
              >
                <option value="">Any class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {multiCampus ? ` · ${options.data?.sections.find((s) => s.campusId === c.campusId)?.campusCode ?? ''}` : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
            {classId && (
              <SectionSelect
                aria-label="Section"
                options={options.data}
                classId={classId}
                value={sectionId}
                onChange={setSectionId}
                placeholder="Any section"
                className="h-8 w-auto text-xs"
              />
            )}
            <NativeSelect aria-label="Gender" value={gender} onChange={(e) => setGender(e.target.value)} className="h-8 w-auto text-xs">
              <option value="">Any gender</option>
              {Object.entries(GENDER_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </NativeSelect>
          </>
        }
        emptyAction={
          can('students:create') ? (
            <Button size="sm" asChild>
              <Link href="/students/new">
                <Users /> Register student
              </Link>
            </Button>
          ) : undefined
        }
      />
    </>
  );
}
