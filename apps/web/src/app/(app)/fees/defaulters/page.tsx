'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NativeSelect } from '@school/ui/form-controls';
import { formatDate } from '@/lib/format';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { Money, studentName, useFeeOptions } from '@/features/fees/shared';
import type { Defaulter } from '@/features/fees/types';

export default function DefaultersPage() {
  const router = useRouter();
  const options = useFeeOptions();
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const columns = useMemo<AppColumnDef<Defaulter>[]>(
    () => [
      {
        id: 'student',
        header: 'Student',
        cell: (c) => (
          <div>
            <p className="font-medium">{studentName(c.row.original.student)}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.student.admissionNumber}
              {c.row.original.className ? ` · ${c.row.original.className} – ${c.row.original.sectionName}` : ''}
            </p>
          </div>
        ),
      },
      {
        id: 'guardian',
        header: 'Primary guardian',
        meta: { className: 'hidden md:table-cell' },
        cell: (c) => (c.row.original.guardian ? `${c.row.original.guardian.name}${c.row.original.guardian.phone ? ` · ${c.row.original.guardian.phone}` : ''}` : '—'),
      },
      { id: 'vouchers', header: 'Vouchers', cell: (c) => c.row.original.vouchers },
      { id: 'oldest', header: 'Oldest due', meta: { className: 'hidden sm:table-cell' }, cell: (c) => `${formatDate(c.row.original.oldestDue)} (${c.row.original.daysOverdue} days)` },
      { id: 'balance', header: 'Overdue', cell: (c) => <Money value={c.row.original.balance} className="font-semibold text-destructive" /> },
    ],
    [],
  );
  const classes = options.data?.classes ?? [];
  const sections = (options.data?.sections ?? []).filter((s) => s.classId === classId);
  return (
    <>
      <PageHeader title="Defaulters" description="Students with unpaid balances on vouchers whose due date has passed, largest first." />
      <DataTable
        endpoint="/fees/defaulters"
        queryKey={['fees', 'defaulters']}
        columns={columns}
        params={{ classId: classId || undefined, sectionId: sectionId || undefined }}
        searchPlaceholder="Student name or admission number…"
        onRowClick={(r) => router.push(`/students/${r.studentId}?tab=fees`)}
        emptyTitle="No overdue fees"
        emptyDescription="Every voucher past its due date has been paid."
        toolbar={
          <>
            <NativeSelect aria-label="Class" value={classId} onChange={(e) => (setClassId(e.target.value), setSectionId(''))} className="w-40">
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Section" value={sectionId} disabled={!classId} onChange={(e) => setSectionId(e.target.value)} className="w-36">
              <option value="">All sections</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
    </>
  );
}
