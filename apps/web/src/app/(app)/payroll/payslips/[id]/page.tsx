'use client';

import { use } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@school/ui/button';
import { Alert, Skeleton } from '@school/ui/display';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { PayslipCard } from '@/features/hr/payslip-card';
import type { PayslipDetail } from '@/features/hr/types';

export default function PayslipPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { canAny } = useSession();
  const q = useQuery({ queryKey: ['hr', 'payslip', id], queryFn: () => api.get<PayslipDetail>(`/payslips/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  const p = q.data;
  if (!p) return <Alert variant="destructive">{errorText(q.error, 'This payslip could not be loaded.')}</Alert>;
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
      <PayslipCard payslip={p} />
    </>
  );
}
