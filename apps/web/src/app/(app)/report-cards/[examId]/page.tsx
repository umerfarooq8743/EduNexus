'use client';

import { Suspense, use } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Alert, Skeleton } from '@school/ui/display';
import { api } from '@/lib/api';
import { ExamReportCard, ReportCardsScreen } from '@/features/assessment/report-card';
import type { ReportCardData } from '@/features/assessment/types';

function Cards({ id }: { id: string }) {
  const params = useSearchParams();
  const filter = { sectionId: params.get('sectionId') };
  const query = useQuery({ queryKey: ['report-cards', id, filter], queryFn: () => api.get<ReportCardData[]>(`/report-cards/${id}`, filter) });
  if (query.isLoading) return <Skeleton className="mx-auto h-[1000px] max-w-[210mm]" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Report cards not available.'}</Alert>;
  return (
    <ReportCardsScreen
      back={`/exams/${id}?tab=results`}
      backLabel="Results"
      count={query.data.length}
      pdf={filter.sectionId ? { path: `/report-cards/${id}/pdf`, body: { sectionId: filter.sectionId }, fileName: 'report-cards.pdf' } : undefined}
    >
      {query.data.map((card) => (
        <ExamReportCard key={card.student.id} card={card} />
      ))}
    </ReportCardsScreen>
  );
}

export default function ReportCardsPage({ params }: { params: Promise<{ examId: string }> }) {
  const { examId } = use(params);
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Cards id={examId} />
    </Suspense>
  );
}
