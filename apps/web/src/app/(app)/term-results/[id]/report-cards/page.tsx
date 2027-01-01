'use client';

import { Suspense, use } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Alert, Skeleton } from '@school/ui/display';
import { api } from '@/lib/api';
import { TermReportCard, ReportCardsScreen } from '@/features/assessment/report-card';
import type { TermReportCardData } from '@/features/assessment/types';

function Cards({ id }: { id: string }) {
  const params = useSearchParams();
  const filter = { sectionId: params.get('sectionId'), studentId: params.get('studentId') };
  const pdfBody = filter.studentId ? { studentId: filter.studentId } : filter.sectionId ? { sectionId: filter.sectionId } : null;
  const query = useQuery({ queryKey: ['term-report-cards', id, filter], queryFn: () => api.get<TermReportCardData[]>(`/term-results/${id}/report-cards`, filter) });
  if (query.isLoading) return <Skeleton className="mx-auto h-[1000px] max-w-[210mm]" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Report cards not available.'}</Alert>;
  return (
    <ReportCardsScreen
      back={`/term-results/${id}`}
      backLabel="Results"
      count={query.data.length}
      pdf={pdfBody ? { path: `/term-results/${id}/report-cards/pdf`, body: pdfBody, fileName: 'report-cards.pdf' } : undefined}
    >
      {query.data.map((card) => (
        <TermReportCard key={card.student.id} card={card} />
      ))}
    </ReportCardsScreen>
  );
}

export default function ReportCardsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Cards id={id} />
    </Suspense>
  );
}
