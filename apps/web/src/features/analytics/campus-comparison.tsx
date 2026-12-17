'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ALL_CAMPUSES } from '@school/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useMoney } from '@/features/fees/shared';
import { axisProps, tooltipStyle } from './charts';

export interface CampusRow {
  campus: { id: string; name: string; code: string };
  enrollment: { activeStudents: number; enrolledThisYear: number; left: number; retention: number | null } | null;
  admissions: { applications: number; admitted: number; conversion: number | null } | null;
  attendance: { rate: number | null; markedDays: number } | null;
  academics: { results: number; average: number | null; passRate: number | null } | null;
  fees: { billed: number; paid: number; collectionRate: number | null; outstanding: number; overdue: number; collectedInRange: number } | null;
  staff: { activeEmployees: number } | null;
  staffAttendance: { rate: number | null; markedDays: number } | null;
  payroll: { runs: number; gross: number; net: number } | null;
}
export type CampusMetricGroup = Exclude<keyof CampusRow, 'campus'>;
export interface CampusComparison {
  academicYear: { id: string; name: string; startDate: string; endDate: string };
  from: string;
  to: string;
  today: string;
  available: Record<CampusMetricGroup, boolean>;
  campuses: CampusRow[];
}

type Kind = 'count' | 'pct' | 'money';
export interface CampusMetric {
  key: string;
  label: string;
  group: CampusMetricGroup;
  kind: Kind;
  value: (r: CampusRow) => number | null | undefined;
  /** Shown under the column to say what the number counts. */
  note: string;
}

export const CAMPUS_METRICS: CampusMetric[] = [
  { key: 'students', label: 'Active students', group: 'enrollment', kind: 'count', value: (r) => r.enrollment?.activeStudents, note: 'Students on roll now' },
  { key: 'retention', label: 'Retention', group: 'enrollment', kind: 'pct', value: (r) => r.enrollment?.retention, note: 'Enrolled this year and not withdrawn or transferred out' },
  { key: 'applications', label: 'Applications', group: 'admissions', kind: 'count', value: (r) => r.admissions?.applications, note: 'For this academic year' },
  { key: 'conversion', label: 'Admitted', group: 'admissions', kind: 'pct', value: (r) => r.admissions?.conversion, note: 'Share of applications admitted' },
  { key: 'attendance', label: 'Student attendance', group: 'attendance', kind: 'pct', value: (r) => r.attendance?.rate, note: 'Daily attendance in the date range' },
  { key: 'average', label: 'Average result', group: 'academics', kind: 'pct', value: (r) => r.academics?.average, note: 'Published results this year' },
  { key: 'passRate', label: 'Pass rate', group: 'academics', kind: 'pct', value: (r) => r.academics?.passRate, note: 'Published results this year' },
  { key: 'collectionRate', label: 'Fees collected', group: 'fees', kind: 'pct', value: (r) => r.fees?.collectionRate, note: 'Paid ÷ billed on this year’s vouchers' },
  { key: 'collected', label: 'Collections', group: 'fees', kind: 'money', value: (r) => r.fees?.collectedInRange, note: 'Payments received in the date range' },
  { key: 'outstanding', label: 'Outstanding', group: 'fees', kind: 'money', value: (r) => r.fees?.outstanding, note: 'Unpaid on this year’s vouchers' },
  { key: 'overdue', label: 'Overdue', group: 'fees', kind: 'money', value: (r) => r.fees?.overdue, note: 'Unpaid after the due date' },
  { key: 'employees', label: 'Employees', group: 'staff', kind: 'count', value: (r) => r.staff?.activeEmployees, note: 'Active staff' },
  { key: 'staffAttendance', label: 'Staff attendance', group: 'staffAttendance', kind: 'pct', value: (r) => r.staffAttendance?.rate, note: 'In the date range; approved leave excluded' },
  { key: 'payroll', label: 'Payroll (net)', group: 'payroll', kind: 'money', value: (r) => r.payroll?.net, note: 'Finalized and paid runs in the date range' },
];

export function useCampusComparison(params = '', enabled = true) {
  const { campusId } = useSession();
  return useQuery({
    queryKey: ['analytics', 'campuses', campusId, params],
    queryFn: () => api.get<CampusComparison>(`/analytics/campuses${params ? `?${params}` : ''}`),
    enabled,
  });
}

export function useMetricFormat() {
  const money = useMoney();
  return (kind: Kind, v: number | null | undefined) => {
    if (v === null || v === undefined) return '—';
    if (kind === 'pct') return `${v.toFixed(1)}%`;
    if (kind === 'money') return money(v);
    return v.toLocaleString();
  };
}

/** One metric across campuses: a single series, so no legend; the value sits at each bar's tip. */
export function CampusMetricChart({ rows, metric }: { rows: CampusRow[]; metric: CampusMetric }) {
  const format = useMetricFormat();
  const data = rows.map((r) => ({ name: r.campus.name, value: metric.value(r) ?? null }));
  const plotted = data.filter((d) => d.value !== null);
  if (plotted.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No {metric.label.toLowerCase()} figures for these campuses yet.</p>;
  return (
    <div className="viz-root" style={{ height: Math.max(120, data.length * 44 + 40) }} role="img" aria-label={`${metric.label} by campus. The same figures are in the table below.`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 4, right: 72 }} barCategoryGap="30%">
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis
            type="number"
            domain={metric.kind === 'pct' ? [0, 100] : [0, 'auto']}
            tickFormatter={(v: number) => (metric.kind === 'pct' ? `${v}%` : metric.kind === 'money' ? Intl.NumberFormat('en', { notation: 'compact' }).format(v) : String(v))}
            {...axisProps}
          />
          <YAxis type="category" dataKey="name" width={140} {...axisProps} />
          <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.5 }} contentStyle={tooltipStyle} formatter={(v) => [format(metric.kind, typeof v === 'number' ? v : null), metric.label]} />
          <Bar dataKey="value" name={metric.label} fill="var(--viz-1)" radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
            <LabelList dataKey="value" position="right" fontSize={12} fill="var(--foreground)" formatter={(v: unknown) => format(metric.kind, typeof v === 'number' ? v : null)} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Campuses as rows, metrics as columns; columns the viewer can't see are left out entirely. */
export function CampusComparisonTable({ data, metrics }: { data: CampusComparison; metrics?: CampusMetric[] }) {
  const format = useMetricFormat();
  const cols = (metrics ?? CAMPUS_METRICS).filter((m) => data.available[m.group]);
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Campus</TableHead>
            {cols.map((m) => (
              <TableHead key={m.key} className="whitespace-nowrap text-right" title={m.note}>
                {m.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.campuses.map((r) => (
            <TableRow key={r.campus.id}>
              <TableCell className="whitespace-nowrap font-medium">{r.campus.name}</TableCell>
              {cols.map((m) => (
                <TableCell key={m.key} className="whitespace-nowrap text-right tabular-nums">
                  {r[m.group] === null ? <span className="text-muted-foreground" title="You don’t have access to this figure for this campus">No access</span> : format(m.kind, m.value(r))}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const CARD_METRICS = ['students', 'attendance', 'average', 'collectionRate', 'staffAttendance'];

/** Dashboard card: shown to people who compare two or more campuses. */
export function CampusComparisonCard() {
  const { can, campusId } = useSession();
  const q = useCampusComparison('', can('analytics:view') && campusId === ALL_CAMPUSES);
  if (!q.data || q.data.campuses.length < 2) return null;
  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
        <div>
          <CardTitle>Campus comparison</CardTitle>
          <CardDescription>
            {q.data.academicYear.name} · attendance from the start of the year to today. Figures come from live records.
          </CardDescription>
        </div>
        <Link href="/analytics/campuses" className="shrink-0 text-sm font-medium text-primary hover:underline">
          Compare in detail
        </Link>
      </CardHeader>
      <CardContent>
        <CampusComparisonTable data={q.data} metrics={CAMPUS_METRICS.filter((m) => CARD_METRICS.includes(m.key))} />
      </CardContent>
    </Card>
  );
}
