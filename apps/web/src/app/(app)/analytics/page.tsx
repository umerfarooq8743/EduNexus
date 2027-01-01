'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import { RISK_LEVEL_LABELS, RISK_LEVELS, type RiskLevel } from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
  Badge,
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
import { Label, NativeSelect } from '@school/ui/form-controls';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { EmptyState, PageHeader } from '@/components/page-header';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { SectionSelect, StatCard, useAcademicOptions } from '@/features/students/shared';
import { SectionChart, SubjectChart } from '@/features/analytics/charts';
import { AnalyticsExportButton } from '@/features/analytics/trends';
import type { AiSummary, AnalyticsOverview, AtRiskRow } from '@/features/analytics/types';

const LEVEL_VARIANT: Record<RiskLevel, 'destructive' | 'warning' | 'success'> = {
  HIGH: 'destructive',
  MEDIUM: 'warning',
  LOW: 'success',
};
const pct = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)}%`);

function useColumns(): AppColumnDef<AtRiskRow>[] {
  return useMemo(
    () => [
      {
        id: 'student',
        header: 'Student',
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.student.name}</p>
            <p className="text-xs text-muted-foreground">{row.original.student.admissionNumber}</p>
          </div>
        ),
      },
      {
        id: 'section',
        header: 'Section',
        cell: ({ row }) => row.original.section.name,
        meta: { className: 'hidden md:table-cell' },
      },
      {
        id: 'risk',
        header: 'Risk',
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <Badge variant={LEVEL_VARIANT[row.original.level]}>
              {RISK_LEVEL_LABELS[row.original.level]}
            </Badge>
            <span className="text-xs tabular-nums text-muted-foreground">
              {row.original.score} pts
            </span>
          </div>
        ),
      },
      {
        id: 'attendance',
        header: 'Attendance',
        cell: ({ row }) => <span className="tabular-nums">{pct(row.original.attendance)}</span>,
        meta: { className: 'hidden lg:table-cell' },
      },
      {
        id: 'latest',
        header: 'Latest result',
        meta: { className: 'hidden lg:table-cell' },
        cell: ({ row }) =>
          row.original.latest ? (
            <span className="tabular-nums">
              {pct(row.original.latest.percentage)}{' '}
              <span className="text-xs text-muted-foreground">· {row.original.latest.exam}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">No published result</span>
          ),
      },
      {
        id: 'factors',
        header: 'Why',
        cell: ({ row }) =>
          row.original.factors.length === 0 ? (
            <span className="text-sm text-muted-foreground">
              {row.original.insufficientData ? 'Not enough data yet' : 'No warning signs'}
            </span>
          ) : (
            <ul className="min-w-[18rem] space-y-0.5 whitespace-normal text-sm">
              {row.original.factors.map((f) => (
                <li key={f.key}>
                  <span className="font-medium">{f.label}</span>{' '}
                  <span className="text-muted-foreground">
                    — {f.detail} (+{f.points})
                  </span>
                </li>
              ))}
            </ul>
          ),
      },
    ],
    [],
  );
}

function SummaryCard({ overview, sectionId }: { overview: AnalyticsOverview; sectionId: string }) {
  const summary = useMutation({
    mutationFn: () => api.post<AiSummary>('/analytics/summary', sectionId ? { sectionId } : {}),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-violet" /> Written summary
          </CardTitle>
          <CardDescription>
            Optional. Only the totals and averages on this page are sent to the AI provider — never
            student names or records.
          </CardDescription>
        </div>
        {overview.aiSummaryAvailable && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => summary.mutate()}
            disabled={summary.isPending || overview.students === 0}
          >
            {summary.isPending ? 'Writing…' : summary.data ? 'Rewrite' : 'Write summary'}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {!overview.aiSummaryAvailable ? (
          <p className="text-sm text-muted-foreground">
            AI summaries are turned off for this school. An administrator can enable them by adding
            an Anthropic API key to the server settings.
          </p>
        ) : summary.isError ? (
          <Alert variant="destructive">
            {errorText(summary.error, 'Could not write a summary.')}
          </Alert>
        ) : summary.data ? (
          <div className="space-y-2">
            <p className="whitespace-pre-line text-sm leading-relaxed">{summary.data.text}</p>
            <p className="text-xs text-muted-foreground">
              Generated {formatDateTime(summary.data.generatedAt)} by AI from the figures above.
              Check before sharing.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Ask for a short plain-language briefing of the figures on this page.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function AnalyticsPage() {
  const router = useRouter();
  const columns = useColumns();
  const options = useAcademicOptions();
  const [sectionId, setSectionId] = useState('');
  const [level, setLevel] = useState<RiskLevel | ''>('');
  const overview = useQuery({
    queryKey: ['analytics', 'overview', sectionId],
    queryFn: () =>
      api.get<AnalyticsOverview>('/analytics/overview', { sectionId: sectionId || undefined }),
  });
  const o = overview.data;

  return (
    <div>
      <PageHeader
        title="Performance analytics"
        description="Live signals from attendance, published results and fees. Each score follows fixed rules, and every reason behind it is listed."
        actions={
          <div className="w-56">
            <Label htmlFor="an-section" className="sr-only">
              Section
            </Label>
            <SectionSelect
              id="an-section"
              options={options.data}
              value={sectionId}
              onChange={setSectionId}
              placeholder="All sections"
            />
          </div>
        }
      />

      {overview.isError ? (
        <Alert variant="destructive">
          {errorText(overview.error, 'Could not load analytics.')}
        </Alert>
      ) : !o ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : !o.year ? (
        <EmptyState
          icon={TrendingUp}
          title="No current academic year"
          description="Set a current academic year to see analytics."
        />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Students assessed"
              value={o.students}
              icon={Users}
              hint={o.year.name}
            />
            <StatCard
              label={RISK_LEVEL_LABELS.HIGH}
              value={o.levels.HIGH}
              icon={AlertTriangle}
              tone="destructive"
              hint="Score of 50 or more"
            />
            <StatCard
              label={RISK_LEVEL_LABELS.MEDIUM}
              value={o.levels.MEDIUM}
              icon={CircleAlert}
              tone="warning"
              hint="Score of 25 to 49"
            />
            <StatCard
              label={RISK_LEVEL_LABELS.LOW}
              value={o.levels.LOW}
              icon={CheckCircle2}
              tone="teal"
              hint="Score under 25"
            />
          </div>

          <SummaryCard overview={o} sectionId={sectionId} />

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
              <div className="space-y-1.5">
                <CardTitle>Students to watch</CardTitle>
                <CardDescription>
                  Highest score first. Points: low attendance 15–35, attendance dropping 15, failed
                  latest exam 30, below the section 10–20, results falling 15, fees overdue 10.
                </CardDescription>
              </div>
              <AnalyticsExportButton
                view="STUDENTS"
                filters={{ sectionId: sectionId || undefined, level: level || undefined }}
              />
            </CardHeader>
            <CardContent>
              <DataTable<AtRiskRow>
                endpoint="/analytics/at-risk"
                queryKey={['analytics', 'at-risk']}
                columns={columns}
                params={{ sectionId: sectionId || undefined, level: level || undefined }}
                searchPlaceholder="Search by name or admission number…"
                emptyTitle="No students match"
                onRowClick={(r) => router.push(`/students/${r.student.id}`)}
                toolbar={
                  <NativeSelect
                    aria-label="Risk level"
                    value={level}
                    onChange={(e) => setLevel(e.target.value as RiskLevel | '')}
                    className="w-44"
                  >
                    <option value="">All risk levels</option>
                    {RISK_LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {RISK_LEVEL_LABELS[l]}
                      </option>
                    ))}
                  </NativeSelect>
                }
              />
            </CardContent>
          </Card>

          <div className="grid gap-6 xl:grid-cols-5">
            <Card className="xl:col-span-3">
              <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
                <div className="space-y-1.5">
                  <CardTitle>Subject difficulty</CardTitle>
                  <CardDescription>
                    Average score in each subject, hardest first. Hover for pass rates.
                  </CardDescription>
                </div>
                <AnalyticsExportButton view="SUBJECTS" filters={{ sectionId: sectionId || undefined }} />
              </CardHeader>
              <CardContent>
                {o.subjects.length === 0 ? (
                  <EmptyState icon={TrendingUp} title="No published results yet" />
                ) : (
                  <SubjectChart rows={o.subjects} />
                )}
              </CardContent>
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>Most common reasons</CardTitle>
                <CardDescription>How many students each warning sign applies to.</CardDescription>
              </CardHeader>
              <CardContent>
                {o.topFactors.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No warning signs right now.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {o.topFactors.map((f) => (
                      <li key={f.label} className="flex items-center justify-between py-2">
                        <span>{f.label}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {f.count} {f.count === 1 ? 'student' : 'students'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
              <div className="space-y-1.5">
                <CardTitle>Section comparison</CardTitle>
                <CardDescription>
                  Latest published result per student, and attendance over the last 60 days.
                </CardDescription>
              </div>
              <AnalyticsExportButton view="SECTIONS" filters={{ sectionId: sectionId || undefined }} />
            </CardHeader>
            <CardContent>
              {o.sections.length === 0 ? (
                <EmptyState icon={TrendingUp} title="No sections to compare" />
              ) : (
                <div className="grid items-start gap-6 xl:grid-cols-5">
                  <div className="min-w-0 xl:col-span-2">
                    <SectionChart rows={o.sections} />
                  </div>
                  <div className="min-w-0 xl:col-span-3 [&_td]:px-2 [&_th]:px-2">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Section</TableHead>
                          <TableHead className="text-right">Students</TableHead>
                          <TableHead className="text-right">Average</TableHead>
                          <TableHead className="text-right">Pass rate</TableHead>
                          <TableHead className="text-right">Attendance</TableHead>
                          <TableHead className="text-right">{RISK_LEVEL_LABELS.HIGH}</TableHead>
                          <TableHead className="hidden text-right sm:table-cell">
                            {RISK_LEVEL_LABELS.MEDIUM}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {o.sections.map((s) => (
                          <TableRow key={s.section.id}>
                            <TableCell className="font-medium">{s.section.name}</TableCell>
                            <TableCell className="text-right tabular-nums">{s.students}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {pct(s.averageScore)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {pct(s.passRate)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {pct(s.attendance)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{s.highRisk}</TableCell>
                            <TableCell className="hidden text-right tabular-nums sm:table-cell">
                              {s.needsAttention}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
