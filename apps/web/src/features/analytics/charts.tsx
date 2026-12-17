'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SectionComparison, SubjectDifficulty } from './types';

export const tooltipStyle = {
  background: 'var(--popover)',
  color: 'var(--popover-foreground)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  fontSize: 12,
};
export const axisProps = {
  tickLine: false,
  axisLine: false,
  fontSize: 12,
  stroke: 'var(--muted-foreground)',
} as const;
const pct = (v: unknown) => (typeof v === 'number' ? `${v.toFixed(1)}%` : 'No data');

const SECTION_SERIES = [
  { key: 'averageScore', label: 'Average score', color: 'var(--viz-1)' },
  { key: 'passRate', label: 'Pass rate', color: 'var(--viz-2)' },
  { key: 'attendance', label: 'Attendance', color: 'var(--viz-3)' },
] as const;

/** Legend in text colours; the swatch beside each name carries the series colour. */
function Legend() {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {SECTION_SERIES.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-sm" style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** Average score, pass rate and attendance per section on one 0–100% axis. */
export function SectionChart({ rows }: { rows: SectionComparison[] }) {
  const data = rows.map((r) => ({
    name: r.section.name,
    averageScore: r.averageScore,
    passRate: r.passRate,
    attendance: r.attendance,
  }));
  return (
    <div className="viz-root">
      <Legend />
      <div
        style={{ height: Math.max(160, rows.length * 40 + 40) }}
        role="img"
        aria-label="Average score, pass rate and attendance by section. The same figures are in the section table."
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            layout="vertical"
            barGap={2}
            barCategoryGap="18%"
            margin={{ left: 4, right: 16 }}
          >
            <CartesianGrid horizontal={false} stroke="var(--border)" />
            <XAxis
              type="number"
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(v: number) => `${v}%`}
              {...axisProps}
            />
            <YAxis type="category" dataKey="name" width={110} {...axisProps} />
            <Tooltip
              cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
              contentStyle={tooltipStyle}
              formatter={(v) => pct(v)}
            />
            {SECTION_SERIES.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                fill={s.color}
                radius={[0, 4, 4, 0]}
                maxBarSize={10}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Subjects by average score, hardest first; one series, so no legend. */
export function SubjectChart({ rows }: { rows: SubjectDifficulty[] }) {
  const data = rows.map((r) => ({
    name: r.name,
    averageScore: r.averageScore,
    passRate: r.passRate,
    students: r.students,
  }));
  return (
    <div
      className="viz-root"
      style={{ height: Math.max(140, rows.length * 34 + 40) }}
      role="img"
      aria-label="Average score by subject, hardest subject first."
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 4, right: 48 }}>
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis
            type="number"
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(v: number) => `${v}%`}
            {...axisProps}
          />
          <YAxis type="category" dataKey="name" width={120} {...axisProps} />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
            contentStyle={tooltipStyle}
            formatter={(v, _n, item) => [
              `${pct(v)} average · ${pct((item.payload as { passRate: number }).passRate)} passed · ${(item.payload as { students: number }).students} students`,
              'Result',
            ]}
          />
          <Bar
            dataKey="averageScore"
            name="Average score"
            fill="var(--viz-1)"
            radius={[0, 4, 4, 0]}
            maxBarSize={20}
            isAnimationActive={false}
          >
            <LabelList
              dataKey="averageScore"
              position="right"
              formatter={(v: unknown) => pct(v)}
              style={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
