'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MARK_SHEET_STATUS_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { api } from '@/lib/api';
import type { CoScholasticSheetList } from './types';

export function CoScholasticStatusBadge({ status }: { status: CoScholasticSheetList['items'][number]['status'] }) {
  if (!status) return <Badge variant="outline">Not started</Badge>;
  return <Badge variant={status === 'APPROVED' ? 'success' : status === 'SUBMITTED' ? 'info' : 'warning'}>{MARK_SHEET_STATUS_LABELS[status]}</Badge>;
}

/** Co-scholastic grading progress per section on the term result page. */
export function CoScholasticCard({ termResultId }: { termResultId: string }) {
  const query = useQuery({
    queryKey: ['co-scholastic', 'sheets', termResultId],
    queryFn: () => api.get<CoScholasticSheetList>(`/co-scholastic/term-results/${termResultId}/sheets`),
  });
  const data = query.data;
  if (query.error) return <Alert variant="destructive">{query.error.message}</Alert>;
  if (!data || data.areas.length === 0 || data.items.length === 0) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Co-scholastic grades</CardTitle>
        <CardDescription>
          {data.areas.map((a) => a.name).join(', ')}. Shown on report cards on their own, never in the percentage. Grades that were started must be approved before publishing.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Section</TableHead>
              <TableHead className="text-right">Graded</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((s) => (
              <TableRow key={s.sectionId}>
                <TableCell className="font-medium">
                  {s.className} – {s.sectionName}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {s.graded} / {s.expected}
                </TableCell>
                <TableCell>
                  <CoScholasticStatusBadge status={s.status} />
                  {s.reviewNote && s.status === 'DRAFT' && <p className="text-xs text-muted-foreground">Returned: {s.reviewNote}</p>}
                </TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant="ghost" asChild>
                    <Link href={`/term-results/${termResultId}/co-scholastic/${s.sectionId}`}>{s.canReview ? 'Review' : 'Open'}</Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
