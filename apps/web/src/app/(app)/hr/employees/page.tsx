'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { UserPlus } from 'lucide-react';
import { EMPLOYEE_STATUSES, EMPLOYEE_STATUS_LABELS, EMPLOYMENT_TYPE_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { NativeSelect } from '@school/ui/form-controls';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { EmployeeDialog } from '@/features/hr/employee-dialog';
import { EmployeeStatusBadge, personName, useEmployeeOptions } from '@/features/hr/shared';
import type { EmployeeRow } from '@/features/hr/types';

export default function EmployeesPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const options = useEmployeeOptions();
  const [status, setStatus] = useState('ACTIVE');
  const [designationId, setDesignationId] = useState('');
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<EmployeeRow>[]>(
    () => [
      {
        id: 'name',
        header: 'Employee',
        meta: { sortField: 'firstName' },
        cell: (c) => (
          <div>
            <p className="font-medium">{personName(c.row.original)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.employeeNumber}</p>
          </div>
        ),
      },
      {
        id: 'designation',
        header: 'Designation',
        cell: (c) => (
          <div>
            <p className="text-sm">{c.row.original.designation?.name ?? '—'}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.department?.name ?? ''}</p>
          </div>
        ),
      },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.campus.name },
      { id: 'type', header: 'Type', meta: { className: 'hidden lg:table-cell' }, cell: (c) => EMPLOYMENT_TYPE_LABELS[c.row.original.employmentType] },
      { id: 'joinDate', header: 'Joined', meta: { sortField: 'joinDate', className: 'hidden lg:table-cell' }, cell: (c) => formatDate(c.row.original.joinDate) },
      { id: 'contact', header: 'Contact', meta: { className: 'hidden xl:table-cell' }, cell: (c) => <span className="text-sm">{c.row.original.phone ?? c.row.original.email ?? '—'}</span> },
      { id: 'status', header: 'Status', cell: (c) => <EmployeeStatusBadge status={c.row.original.status} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Employees"
        description="Teaching and non-teaching staff across your campuses."
        actions={
          canAny('employees:create') && (
            <Button onClick={() => setOpen(true)}>
              <UserPlus /> Add employee
            </Button>
          )
        }
      />
      <DataTable
        endpoint="/employees"
        queryKey={['hr', 'employees']}
        columns={columns}
        params={{ status: status || undefined, designationId: designationId || undefined }}
        searchPlaceholder="Name, employee number, email or phone…"
        onRowClick={(r) => router.push(`/hr/employees/${r.id}`)}
        emptyTitle="No employees"
        emptyDescription="Add your staff to manage attendance, leave and payroll."
        toolbar={
          <>
            <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
              <option value="">All statuses</option>
              {EMPLOYEE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {EMPLOYEE_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Designation" value={designationId} onChange={(e) => setDesignationId(e.target.value)} className="w-48">
              <option value="">All designations</option>
              {(options.data?.designations ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
      <EmployeeDialog open={open} onOpenChange={setOpen} onSaved={(id) => router.push(`/hr/employees/${id}`)} />
    </>
  );
}
