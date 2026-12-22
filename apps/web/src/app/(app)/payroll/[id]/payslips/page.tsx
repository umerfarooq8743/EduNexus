'use client';

import { use } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Skeleton } from '@school/ui/display';
import { api, errorText } from '@/lib/api';
import { ReportCardsScreen } from '@/features/assessment/report-card';
import { PayslipCard } from '@/features/hr/payslip-card';
import type { PayslipDetail } from '@/features/hr/types';

/** Every payslip of one payroll, one to a page. */
export default function PrintPayslipsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useQuery({ queryKey: ['hr', 'payslips-print', id], queryFn: () => api.get<PayslipDetail[]>(`/payroll-runs/${id}/payslips`) });
  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (!q.data) return <Alert variant="destructive">{errorText(q.error, 'The payslips could not be loaded.')}</Alert>;
  return (
    <ReportCardsScreen back={`/payroll/${id}`} backLabel="Payroll" count={q.data.length}>
      {q.data.map((p) => (
        <div key={p.id} className="break-after-page last:break-after-auto">
          <PayslipCard payslip={p} />
        </div>
      ))}
    </ReportCardsScreen>
  );
}
