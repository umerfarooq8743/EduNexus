'use client';

import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Barcode as BarcodeIcon } from 'lucide-react';
import { Alert, Skeleton } from '@school/ui/display';
import { EmptyState } from '@/components/page-header';
import { ReportCardsScreen } from '@/features/assessment/report-card';
import { LabelSheet } from '@/features/operations/labels';
import { api } from '@/lib/api';

interface AssetLabel {
  id: string;
  tag: string;
  name: string;
  location: string | null;
  campus: { name: string };
}

export default function AssetLabelsPage() {
  const ids = useSearchParams().get('ids') ?? '';
  const q = useQuery({
    queryKey: ['inventory', 'labels', ids],
    queryFn: () => api.get<{ items: AssetLabel[] }>('/inventory/assets/labels', { ids }),
    enabled: ids !== '',
  });
  if (ids === '')
    return (
      <EmptyState
        icon={BarcodeIcon}
        title="No labels to print"
        description="Choose assets in the asset list first."
      />
    );
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data)
    return (
      <Alert variant="destructive">{q.error?.message ?? 'The labels could not be loaded.'}</Alert>
    );
  return (
    <ReportCardsScreen back="/inventory" backLabel="Inventory" count={q.data.items.length}>
      <LabelSheet
        items={q.data.items.map((a) => ({
          id: a.id,
          code: a.tag,
          title: a.name,
          detail: [a.campus.name, a.location].filter(Boolean).join(' · '),
        }))}
      />
    </ReportCardsScreen>
  );
}
