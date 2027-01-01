'use client';

import { useMemo, useState } from 'react';
import { Building2 } from 'lucide-react';
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@school/ui/display';
import { Input, Label, NativeSelect } from '@school/ui/form-controls';
import { errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useAcademicOptions } from '@/features/students/shared';
import { AnalyticsExportButton } from '@/features/analytics/trends';
import { CAMPUS_METRICS, CampusComparisonTable, CampusMetricChart, useCampusComparison } from '@/features/analytics/campus-comparison';

export default function CampusComparisonPage() {
  const options = useAcademicOptions();
  const [yearId, setYearId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [metricKey, setMetricKey] = useState('attendance');
  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (yearId) p.set('academicYearId', yearId);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    return p.toString();
  }, [yearId, from, to]);
  const q = useCampusComparison(params);
  const data = q.data;
  const metrics = data ? CAMPUS_METRICS.filter((m) => data.available[m.group]) : [];
  const metric = metrics.find((m) => m.key === metricKey) ?? metrics[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campus comparison"
        description="Enrollment, admissions, attendance, results, fees, staff and payroll side by side. Every figure comes from live records, and you only see the modules your role allows."
      />

      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="cc-year">Academic year</Label>
            <NativeSelect id="cc-year" value={yearId} onChange={(e) => setYearId(e.target.value)}>
              <option value="">Current year</option>
              {(options.data?.academicYears ?? []).map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-from">From</Label>
            <Input id="cc-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-to">To</Label>
            <Input id="cc-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-metric">Chart</Label>
            <NativeSelect id="cc-metric" value={metric?.key ?? ''} onChange={(e) => setMetricKey(e.target.value)} disabled={!metrics.length}>
              {metrics.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        </CardContent>
      </Card>

      {q.isLoading ? (
        <Skeleton className="h-80 w-full" />
      ) : q.isError ? (
        <Alert variant="destructive">{errorText(q.error, 'The comparison could not be loaded.')}</Alert>
      ) : !data || data.campuses.length === 0 ? (
        <Card>
          <EmptyState
            icon={Building2}
            title="No campuses to compare"
            description="Campus comparison needs campus-wide access to analytics. Section-level access shows its figures under Performance analytics."
          />
        </Card>
      ) : (
        <>
          {metric && (
            <Card>
              <CardHeader>
                <CardTitle>{metric.label}</CardTitle>
                <CardDescription>
                  {metric.note} · {data.academicYear.name} · {formatDate(data.from)} – {formatDate(data.to)}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <CampusMetricChart rows={data.campuses} metric={metric} />
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
              <div className="space-y-1.5">
                <CardTitle>All figures</CardTitle>
                <CardDescription>
                  Hover a column heading to see what it counts. “No access” means your role can’t see that module at that campus.
                </CardDescription>
              </div>
              <AnalyticsExportButton
                view="CAMPUSES"
                filters={{ academicYearId: yearId || undefined, from: from || undefined, to: to || undefined }}
              />
            </CardHeader>
            <CardContent>
              <CampusComparisonTable data={data} />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
