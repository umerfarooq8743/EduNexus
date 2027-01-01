'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ANALYTICS_EXPORT_VIEW_LABELS, REPORT_FORMAT_LABELS, REPORT_FORMATS, type AnalyticsExportView, type AnalyticsSnapshotSource, type ReportFormat } from '@school/shared';
import { Button } from '@school/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@school/ui/overlays';
import { downloadFile, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { formatDate } from '@/lib/format';
import { axisProps, tooltipStyle } from './charts';

export interface HistoryPoint {
  date: string;
  source: AnalyticsSnapshotSource;
  students: number;
  attendance: number | null;
  averageScore: number | null;
  passRate: number | null;
  highRisk: number;
  needsAttention: number;
  onTrack: number;
  fees: { billed: number; paid: number; collectionRate: number | null; overdue: number } | null;
}
export interface AnalyticsHistory {
  target: { kind: 'campus' | 'section'; campus: { id: string; name: string }; section: { id: string; name: string } | null };
  from: string;
  to: string;
  feesVisible: boolean;
  points: HistoryPoint[];
}

export interface TrendMetric {
  key: string;
  label: string;
  kind: 'pct' | 'count';
  value: (p: HistoryPoint) => number | null;
  fees?: boolean;
}

/** One measure per chart: percentages share a 0–100 axis, counts start at zero. */
export const TREND_METRICS: TrendMetric[] = [
  { key: 'attendance', label: 'Attendance', kind: 'pct', value: (p) => p.attendance },
  { key: 'averageScore', label: 'Average score', kind: 'pct', value: (p) => p.averageScore },
  { key: 'passRate', label: 'Pass rate', kind: 'pct', value: (p) => p.passRate },
  { key: 'highRisk', label: 'High-risk students', kind: 'count', value: (p) => p.highRisk },
  { key: 'needsAttention', label: 'Students needing attention', kind: 'count', value: (p) => p.needsAttention },
  { key: 'collection', label: 'Fees collected', kind: 'pct', value: (p) => p.fees?.collectionRate ?? null, fees: true },
];

const fmt = (kind: TrendMetric['kind'], v: unknown) => (typeof v !== 'number' ? 'No data' : kind === 'pct' ? `${v.toFixed(1)}%` : String(v));
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A single-series line of one measure over the stored days; no legend, the title names the series. */
export function TrendChart({ metric, points }: { metric: TrendMetric; points: HistoryPoint[] }) {
  const data = points.map((p) => ({ date: p.date, value: metric.value(p) }));
  const values = data.map((d) => d.value).filter((v): v is number => v !== null);
  const latest = values.at(-1);
  return (
    <div className="viz-root">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{metric.label}</p>
        <p className="text-sm tabular-nums text-muted-foreground">{latest === undefined ? 'No data' : `Latest ${fmt(metric.kind, latest)}`}</p>
      </div>
      <div
        className="h-40"
        role="img"
        aria-label={`${metric.label} by day, ${points.length} snapshots${latest === undefined ? '' : `, latest ${fmt(metric.kind, latest)}`}. The same figures are in the table.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ left: 0, right: 12, top: 6, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={24} {...axisProps} />
            <YAxis
              width={44}
              allowDecimals={metric.kind === 'pct'}
              domain={metric.kind === 'pct' ? [0, 100] : [0, 'auto']}
              ticks={metric.kind === 'pct' ? [0, 25, 50, 75, 100] : undefined}
              tickFormatter={(v: number) => (metric.kind === 'pct' ? `${v}%` : String(v))}
              {...axisProps}
            />
            <Tooltip
              cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }}
              contentStyle={tooltipStyle}
              labelFormatter={(d) => (typeof d === 'string' ? formatDate(d) : '')}
              formatter={(v) => [fmt(metric.kind, v), metric.label]}
            />
            <Line
              type="monotone"
              dataKey="value"
              name={metric.label}
              stroke="var(--viz-1)"
              strokeWidth={2}
              dot={points.length <= 31 ? { r: 3, fill: 'var(--viz-1)', stroke: 'var(--card)', strokeWidth: 2 } : false}
              activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/**
 * Download one analytics view as Excel or CSV. Shown only with analytics:export; the server checks the
 * permission again, applies the same scope as the page and records the export in the audit log.
 */
export function AnalyticsExportButton({ view, filters = {} }: { view: AnalyticsExportView; filters?: Record<string, string | undefined> }) {
  const { can } = useSession();
  const [busy, setBusy] = useState(false);
  if (!can('analytics:export')) return null;
  const run = async (format: ReportFormat) => {
    setBusy(true);
    try {
      const body = Object.fromEntries(Object.entries({ view, format, ...filters }).filter(([, v]) => v));
      await downloadFile('/analytics/export', body, `analytics.${format === 'CSV' ? 'csv' : 'xlsx'}`);
    } catch (e) {
      toast.error(errorText(e, 'The export could not be prepared.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={busy} aria-label={`Export ${ANALYTICS_EXPORT_VIEW_LABELS[view]}`}>
          <Download /> {busy ? 'Preparing…' : 'Export'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {REPORT_FORMATS.map((f) => (
          <DropdownMenuItem key={f} onSelect={() => void run(f)}>
            {REPORT_FORMAT_LABELS[f]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
