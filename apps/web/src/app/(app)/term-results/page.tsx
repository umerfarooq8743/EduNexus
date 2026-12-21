'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Button } from '@school/ui/button';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { TermResultDialog, TermStatusBadge } from '@/features/assessment/term-result';
import type { TermResultRecord } from '@/features/assessment/types';

export default function TermResultsPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<TermResultRecord>[]>(
    () => [
      {
        id: 'name',
        header: 'Result',
        meta: { sortField: 'name' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.name}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.academicYear.name}
              {c.row.original.academicSession ? ` · ${c.row.original.academicSession.name}` : ''}
            </p>
          </div>
        ),
      },
      { id: 'exams', header: 'Made up of', cell: (c) => <span className="whitespace-normal text-sm">{c.row.original.exams.map((e) => `${e.exam.name} ${e.weight}%`).join(' + ')}</span> },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden lg:table-cell' }, cell: (c) => c.row.original.campus.name },
      { id: 'status', header: 'Status', meta: { sortField: 'status' }, cell: (c) => <TermStatusBadge status={c.row.original.status} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Term results"
        description="Term and annual results that combine several exams, for example 30% mid-term and 70% final."
        actions={
          canAny('exams:create') && (
            <Button onClick={() => setOpen(true)}>
              <Plus /> New term result
            </Button>
          )
        }
      />
      <DataTable
        endpoint="/term-results"
        queryKey={['term-results', 'list']}
        columns={columns}
        searchPlaceholder="Search results…"
        onRowClick={(r) => router.push(`/term-results/${r.id}`)}
        emptyTitle="No term results yet"
        emptyDescription="Combine two or more exams into one weighted result."
      />
      {open && <TermResultDialog onClose={() => setOpen(false)} onSaved={(id) => router.push(`/term-results/${id}`)} />}
    </>
  );
}
