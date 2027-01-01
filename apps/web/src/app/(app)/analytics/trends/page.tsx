'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, LineChart as LineChartIcon } from 'lucide-react';
import { toast } from 'sonner';
import { ANALYTICS_SNAPSHOT_HOUR, ANALYTICS_SNAPSHOT_SOURCE_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@school/ui/display';
import { Input, Label, NativeSelect } from '@school/ui/form-controls';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useMoney } from '@/features/fees/shared';
import { useCampusesWith, useCanAt } from '@/features/admissions/dialogs';
import { EmptyState, PageHeader } from '@/components/page-header';
import { SectionSelect, useAcademicOptions } from '@/features/students/shared';
import { AnalyticsExportButton, TREND_METRICS, TrendChart, type AnalyticsHistory } from '@/features/analytics/trends';

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);

interface SnapshotResult {
  date: string;
  campuses: { campus: { id: string; name: string }; sections: number; students: number }[];
}

export default function AnalyticsTrendsPage() {
  const queryClient = useQueryClient();
  const canAt = useCanAt();
  const formatMoney = useMoney();
  const { allowed, preferred } = useCampusesWith('analytics:view');
  const options = useAcademicOptions();
  const [campusChoice, setCampusChoice] = useState('');
  const campusId = campusChoice || preferred;
  const [sectionId, setSectionId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [view, setView] = useState<'charts' | 'table'>('charts');

  const filters = useMemo(
    () => ({ campusId: sectionId ? undefined : campusId || undefined, sectionId: sectionId || undefined, from: from || undefined, to: to || undefined }),
    [campusId, sectionId, from, to],
  );
  const history = useQuery({
    queryKey: ['analytics', 'history', filters],
    queryFn: () => api.get<AnalyticsHistory>('/analytics/history', filters),
    enabled: Boolean(campusId || sectionId),
  });
  const snapshot = useMutation({
    mutationFn: () => api.post<SnapshotResult>('/analytics/snapshots', { campusId }),
    onSuccess: (res) => {
      const c = res.campuses[0];
      toast.success(c ? `Snapshot taken for ${c.campus.name}: ${c.sections} sections, ${c.students} students` : 'Snapshot taken');
      void queryClient.invalidateQueries({ queryKey: ['analytics', 'history'] });
    },
    onError: (e) => toast.error(errorText(e, 'The snapshot could not be taken.')),
  });

  const data = history.data;
  const metrics = data ? TREND_METRICS.filter((m) => !m.fees || (data.feesVisible && data.target.kind === 'campus')) : [];
  const showFees = Boolean(data?.feesVisible && data.target.kind === 'campus');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics trends"
        description={`How attendance, results and risk have moved over time. A snapshot of the totals is stored every day after ${ANALYTICS_SNAPSHOT_HOUR}:00; no student names or records are kept in it.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <AnalyticsExportButton view="HISTORY" filters={filters} />
            {campusId && canAt(campusId, 'analytics:configure') && (
              <Button size="sm" onClick={() => snapshot.mutate()} disabled={snapshot.isPending}>
                <Camera /> {snapshot.isPending ? 'Taking snapshot…' : 'Take snapshot now'}
              </Button>
            )}
          </div>
        }
      />

      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5">
            <Label htmlFor="tr-campus">Campus</Label>
            <NativeSelect
              id="tr-campus"
              value={campusId}
              onChange={(e) => {
                setCampusChoice(e.target.value);
                setSectionId('');
              }}
              disabled={allowed.length < 2}
            >
              {allowed.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tr-section">Section</Label>
            <SectionSelect id="tr-section" options={options.data} campusId={campusId || undefined} value={sectionId} onChange={setSectionId} placeholder="Whole campus" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tr-from">From</Label>
            <Input id="tr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tr-to">To</Label>
            <Input id="tr-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tr-view">Show as</Label>
            <NativeSelect id="tr-view" value={view} onChange={(e) => setView(e.target.value as 'charts' | 'table')}>
              <option value="charts">Charts</option>
              <option value="table">Table</option>
            </NativeSelect>
          </div>
        </CardContent>
      </Card>

      {!campusId && !sectionId ? (
        <Card>
          <EmptyState icon={LineChartIcon} title="Nothing to show" description="Your role has no analytics access at any campus." />
        </Card>
      ) : history.isLoading ? (
        <Skeleton className="h-80 w-full" />
      ) : history.isError ? (
        <Alert variant="destructive">{errorText(history.error, 'The trends could not be loaded.')}</Alert>
      ) : !data || data.points.length === 0 ? (
        <Card>
          <EmptyState
            icon={LineChartIcon}
            title="No snapshots in this period"
            description={`The first daily snapshot is stored after ${ANALYTICS_SNAPSHOT_HOUR}:00. Days before analytics history was switched on can't be filled in.`}
          />
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{data.target.section ? `${data.target.campus.name} · ${data.target.section.name}` : data.target.campus.name}</CardTitle>
            <CardDescription>
              {data.points.length} {data.points.length === 1 ? 'day' : 'days'} · {formatDate(data.from)} – {formatDate(data.to)}
              {data.target.kind === 'campus' && !data.feesVisible ? ' · Fee figures need permission to view fees' : ''}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {view === 'charts' ? (
              <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                {metrics.map((m) => (
                  <TrendChart key={m.key} metric={m} points={data.points} />
                ))}
              </div>
            ) : (
              <div className="[&_td]:px-2 [&_th]:px-2">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead className="hidden md:table-cell">Taken</TableHead>
                      <TableHead className="text-right">Students</TableHead>
                      <TableHead className="text-right">Attendance</TableHead>
                      <TableHead className="text-right">Average</TableHead>
                      <TableHead className="text-right">Pass rate</TableHead>
                      <TableHead className="text-right">High risk</TableHead>
                      <TableHead className="text-right">Needs attention</TableHead>
                      {showFees && (
                        <>
                          <TableHead className="text-right">Billed</TableHead>
                          <TableHead className="text-right">Collected</TableHead>
                          <TableHead className="text-right">Overdue</TableHead>
                        </>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...data.points].reverse().map((p) => (
                      <TableRow key={p.date}>
                        <TableCell className="font-medium">{formatDate(p.date)}</TableCell>
                        <TableCell className="hidden text-muted-foreground md:table-cell">{ANALYTICS_SNAPSHOT_SOURCE_LABELS[p.source]}</TableCell>
                        <TableCell className="text-right tabular-nums">{p.students}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(p.attendance)}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(p.averageScore)}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(p.passRate)}</TableCell>
                        <TableCell className="text-right tabular-nums">{p.highRisk}</TableCell>
                        <TableCell className="text-right tabular-nums">{p.needsAttention}</TableCell>
                        {showFees && (
                          <>
                            <TableCell className="text-right tabular-nums">{p.fees ? formatMoney(p.fees.billed) : '—'}</TableCell>
                            <TableCell className="text-right tabular-nums">{pct(p.fees?.collectionRate)}</TableCell>
                            <TableCell className="text-right tabular-nums">{p.fees ? formatMoney(p.fees.overdue) : '—'}</TableCell>
                          </>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
