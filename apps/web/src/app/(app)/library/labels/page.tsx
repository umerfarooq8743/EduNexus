'use client';

import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Barcode as BarcodeIcon } from 'lucide-react';
import { Alert, Skeleton } from '@school/ui/display';
import { EmptyState } from '@/components/page-header';
import { ReportCardsScreen } from '@/features/assessment/report-card';
import { LabelSheet } from '@/features/operations/labels';
import { api } from '@/lib/api';

interface CopyLabel {
  id: string;
  accessionNumber: string;
  book: { title: string; author: string; shelf: string | null; campus: { name: string } };
}

export default function LibraryLabelsPage() {
  const params = useSearchParams();
  const query = {
    bookIds: params.get('books') ?? undefined,
    copyIds: params.get('copies') ?? undefined,
  };
  const q = useQuery({
    queryKey: ['library', 'labels', query],
    queryFn: () =>
      api.get<{ total: number; limit: number; items: CopyLabel[] }>('/library/labels', query),
  });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data)
    return (
      <Alert variant="destructive">{q.error?.message ?? 'The labels could not be loaded.'}</Alert>
    );
  const { items, total, limit } = q.data;
  return (
    <ReportCardsScreen back="/library" backLabel="Library" count={items.length}>
      {total > limit && (
        <Alert variant="warning" className="print:hidden">
          Only the first {limit} of {total} labels are shown. Choose fewer books at a time.
        </Alert>
      )}
      {items.length === 0 ? (
        <EmptyState
          icon={BarcodeIcon}
          title="No labels to print"
          description="Choose books or copies in the catalogue first."
        />
      ) : (
        <LabelSheet
          items={items.map((c) => ({
            id: c.id,
            code: c.accessionNumber,
            title: c.book.title,
            detail: [c.book.author, c.book.shelf ? `Shelf ${c.book.shelf}` : null]
              .filter(Boolean)
              .join(' · '),
          }))}
        />
      )}
    </ReportCardsScreen>
  );
}
