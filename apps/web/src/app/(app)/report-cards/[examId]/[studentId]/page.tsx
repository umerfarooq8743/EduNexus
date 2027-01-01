'use client';

import { use } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Skeleton } from '@school/ui/display';
import { api } from '@/lib/api';
import { ExamReportCard, ReportCardsScreen } from '@/features/assessment/report-card';
import type { ReportCardData } from '@/features/assessment/types';

export default function ReportCardPage({ params }: { params: Promise<{ examId: string; studentId: string }> }) {
  const { examId, studentId } = use(params);
  const query = useQuery({
    queryKey: ['report-card', examId, studentId],
    queryFn: () => api.get<ReportCardData>(`/report-cards/${examId}/students/${studentId}`),
  });
  if (query.isLoading) return <Skeleton className="mx-auto h-[1000px] max-w-[210mm]" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Report card not available.'}</Alert>;
  return (
    <ReportCardsScreen back={`/exams/${examId}?tab=results`} backLabel="Results" count={1} pdf={{ path: `/report-cards/${examId}/pdf`, body: { studentId }, fileName: 'report-card.pdf' }}>
      <ExamReportCard card={query.data} />
    </ReportCardsScreen>
  );
}
