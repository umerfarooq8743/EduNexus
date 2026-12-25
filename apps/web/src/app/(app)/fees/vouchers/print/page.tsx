'use client';

import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { Alert, Skeleton } from '@school/ui/display';
import { api } from '@/lib/api';
import { EmptyState } from '@/components/page-header';
import { ReportCardsScreen } from '@/features/assessment/report-card';
import { VoucherCard } from '@/features/fees/voucher-card';
import type { VoucherPrint } from '@/features/fees/types';

export default function PrintVouchersPage() {
  const params = Object.fromEntries(useSearchParams());
  const q = useQuery({ queryKey: ['fees', 'voucher-print', params], queryFn: () => api.get<{ total: number; limit: number; items: VoucherPrint[] }>('/fee-vouchers/print', params) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <Alert variant="destructive">{q.error?.message ?? 'The vouchers could not be loaded.'}</Alert>;
  const { items, total, limit } = q.data;
  return (
    <ReportCardsScreen back="/fees/vouchers" backLabel="Vouchers" count={items.length}>
      {total > limit && (
        <Alert variant="warning" className="print:hidden">
          Only the first {limit} of {total} vouchers are shown. Choose one class at a time to print them all.
        </Alert>
      )}
      {items.length === 0 && <EmptyState icon={FileText} title="No vouchers to print" description="There are none for this month and class. Generate them first, or choose another month." />}
      {items.map((v) => (
        <div key={v.id} className="mx-auto max-w-3xl break-after-page last:break-after-auto print:max-w-none">
          <VoucherCard voucher={v} className="print:border-0" />
        </div>
      ))}
    </ReportCardsScreen>
  );
}
