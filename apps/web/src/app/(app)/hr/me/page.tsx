'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, UserX } from 'lucide-react';
import { Button } from '@school/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DataTable } from '@/components/data-table';
import { EmptyState, PageHeader } from '@/components/page-header';
import { Money } from '@/features/fees/shared';
import { ApplyDialog, Balances, LeaveActionDialog, useLeaveColumns, type LeaveAction } from '@/features/hr/leave';
import { PayrollStatusBadge } from '@/features/hr/shared';
import type { MyPayslips } from '@/features/hr/types';

export default function MyLeaveAndPayPage() {
  const { canAny } = useSession();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<LeaveAction | null>(null);
  const columns = useLeaveColumns(setAction);
  const slips = useQuery({ queryKey: ['hr', 'my-payslips'], queryFn: () => api.get<MyPayslips>('/payslips/mine') });

  if (slips.isLoading) return <Skeleton className="h-96 w-full" />;
  if (slips.data && !slips.data.employee) {
    return (
      <>
        <PageHeader title="My leave & pay" />
        <Card>
          <EmptyState icon={UserX} title="No employee record" description="Your account isn’t linked to an employee record yet. Ask HR to link it." />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title="My leave & pay"
        description="Your leave balances, requests and payslips."
        actions={
          canAny('leave:create') && (
            <Button onClick={() => setOpen(true)}>
              <CalendarPlus /> Apply for leave
            </Button>
          )
        }
      />
      <div className="space-y-6">
        <Balances />
        <div className="space-y-2">
          <h2 className="text-base font-semibold">My leave requests</h2>
          <DataTable endpoint="/leave-requests" queryKey={['hr', 'leave', 'mine']} columns={columns} params={{ mine: 'true' }} searchPlaceholder="Reason…" emptyTitle="No leave requests" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>My payslips</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            {(slips.data?.items ?? []).length === 0 ? (
              <p className="px-6 pb-6 text-sm text-muted-foreground">Payslips appear here once a payroll is finalized.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Gross</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Deductions</TableHead>
                    <TableHead className="text-right">Net pay</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {slips.data!.items.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell>
                        <Link href={`/payroll/payslips/${s.id}`} className="font-medium hover:underline">
                          {s.periodLabel}
                        </Link>
                      </TableCell>
                      <TableCell className="hidden text-right sm:table-cell">
                        <Money value={s.grossPay} />
                      </TableCell>
                      <TableCell className="hidden text-right sm:table-cell">
                        <Money value={s.totalDeductions} />
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        <Money value={s.netPay} />
                      </TableCell>
                      <TableCell>
                        <PayrollStatusBadge status={s.run.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
      <ApplyDialog open={open} onOpenChange={setOpen} forOthers={false} />
      <LeaveActionDialog action={action} onClose={() => setAction(null)} />
    </>
  );
}
