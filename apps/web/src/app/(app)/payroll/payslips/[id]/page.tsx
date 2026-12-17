'use client';

import { use } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { PAYMENT_METHOD_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, Skeleton } from '@school/ui/display';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { Money } from '@/features/fees/shared';
import { PayrollStatusBadge } from '@/features/hr/shared';
import type { PayslipDetail, PayslipLine } from '@/features/hr/types';

/** One line from a stored address ({ line1, line2, city, ... }); empty parts are skipped. */
function addressText(a: Record<string, string | null | undefined> | null) {
  if (!a) return '';
  return ['line1', 'line2', 'city', 'state', 'postalCode', 'country']
    .map((k) => a[k]?.trim())
    .filter(Boolean)
    .join(', ');
}

function Lines({ title, lines, total, totalLabel }: { title: string; lines: PayslipLine[]; total: number; totalLabel: string }) {
  return (
    <div>
      <p className="mb-2 text-sm font-semibold">{title}</p>
      <table className="w-full text-sm">
        <tbody>
          {lines.map((l) => (
            <tr key={l.position} className="border-b last:border-0">
              <td className="py-1.5">{l.name}</td>
              <td className="py-1.5 text-right tabular-nums">
                <Money value={l.amount} />
              </td>
            </tr>
          ))}
          {lines.length === 0 && (
            <tr>
              <td className="py-1.5 text-muted-foreground">None</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="pt-2">{totalLabel}</td>
            <td className="pt-2 text-right tabular-nums">
              <Money value={total} />
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default function PayslipPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { canAny } = useSession();
  const q = useQuery({ queryKey: ['hr', 'payslip', id], queryFn: () => api.get<PayslipDetail>(`/payslips/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  const p = q.data;
  if (!p) return <Alert variant="destructive">{errorText(q.error, 'This payslip could not be loaded.')}</Alert>;
  const earnings = p.lines.filter((l) => l.type === 'EARNING');
  const deductions = p.lines.filter((l) => l.type === 'DEDUCTION');
  const back = canAny('payroll:view') ? { href: `/payroll/${p.run.id}`, label: `Payroll ${p.run.number}` } : { href: '/hr/me', label: 'My leave & pay' };
  return (
    <>
      <div className="mb-3 flex items-center justify-between print:hidden">
        <Link href={back.href} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> {back.label}
        </Link>
        <Button variant="outline" onClick={() => window.print()}>
          <Printer /> Print
        </Button>
      </div>
      {p.run.status === 'REVERSED' && (
        <Alert variant="destructive" className="mb-4">
          This payroll was reversed. The payslip is kept for the record and is not payable.
        </Alert>
      )}
      <Card className="mx-auto max-w-3xl print:border-0 print:shadow-none">
        <CardContent className="space-y-6 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
            <div>
              <p className="text-lg font-semibold">{p.organization?.name ?? p.campus.name}</p>
              <p className="text-sm text-muted-foreground">{p.campus.name}</p>
              {addressText(p.campus.address) && <p className="text-xs text-muted-foreground">{addressText(p.campus.address)}</p>}
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold">Payslip · {p.periodLabel}</p>
              <p className="text-xs text-muted-foreground">{p.run.number}</p>
              <div className="mt-1">
                <PayrollStatusBadge status={p.run.status} />
              </div>
            </div>
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Employee</dt>
              <dd className="font-medium">{p.employeeName}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Employee number</dt>
              <dd>{p.employee.employeeNumber}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Designation</dt>
              <dd>{p.designation ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Department</dt>
              <dd>{p.department ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Joined</dt>
              <dd>{formatDate(p.employee.joinDate)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Days paid</dt>
              <dd className="tabular-nums">
                {p.payableDays} of {p.workingDays}
                {p.unpaidDays ? ` · ${p.unpaidDays} unpaid` : ''}
              </dd>
            </div>
          </dl>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            <Lines title="Earnings" lines={earnings} total={p.grossPay} totalLabel="Gross pay" />
            <Lines title="Deductions" lines={deductions} total={p.totalDeductions} totalLabel="Total deductions" />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-4">
            <div className="text-sm text-muted-foreground">
              {PAYMENT_METHOD_LABELS[p.paymentMethod]}
              {p.bankName ? ` · ${p.bankName}` : ''}
              {p.accountNumber ? ` · ${p.accountNumber}` : ''}
              {p.run.paidOn ? ` · paid ${formatDate(p.run.paidOn)}` : ''}
            </div>
            <div className="text-right">
              <p className="text-sm text-muted-foreground">Net pay</p>
              <p className="text-2xl font-semibold tabular-nums">
                <Money value={p.netPay} />
              </p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">This payslip is generated by the system and doesn’t need a signature.</p>
        </CardContent>
      </Card>
    </>
  );
}
