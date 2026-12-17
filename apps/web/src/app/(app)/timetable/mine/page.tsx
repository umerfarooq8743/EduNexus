'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarX2, Printer } from 'lucide-react';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, Skeleton } from '@school/ui/display';
import { api, errorText } from '@/lib/api';
import { EmptyState, PageHeader } from '@/components/page-header';
import { TimetableGrid, type TimetableLesson, type TimetableShift } from '@/features/timetable/shared';

interface MyTimetable {
  kind: 'teacher' | 'student' | 'none';
  year: { id: string; name: string } | null;
  entries: (TimetableLesson & { sectionName: string })[];
  shifts: TimetableShift[];
}

export default function MyTimetablePage() {
  const q = useQuery({ queryKey: ['timetable', 'mine'], queryFn: () => api.get<MyTimetable>('/timetables/mine') });
  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (!q.data) return <Alert variant="destructive">{errorText(q.error, 'Your timetable could not be loaded.')}</Alert>;
  const d = q.data;
  return (
    <>
      <PageHeader
        title="My timetable"
        description={d.year ? `Published timetable for ${d.year.name}.` : 'No current academic year is set.'}
        actions={
          d.entries.length > 0 && (
            <Button variant="outline" onClick={() => window.print()} className="print:hidden">
              <Printer /> Print
            </Button>
          )
        }
      />
      <Card>
        {d.entries.length === 0 ? (
          <EmptyState icon={CalendarX2} title="No lessons yet" description="Your lessons appear here once a timetable that includes you is published." />
        ) : (
          <CardContent className="p-3">
            <TimetableGrid shifts={d.shifts} lessons={d.entries} show={d.kind === 'student' ? 'teacher' : 'section'} />
          </CardContent>
        )}
      </Card>
    </>
  );
}
