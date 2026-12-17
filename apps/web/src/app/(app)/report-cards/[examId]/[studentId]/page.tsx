'use client';

import { use } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { EXAM_TYPE_LABELS, GENDER_LABELS, GUARDIAN_RELATIONSHIP_LABELS, type Gender, type GuardianRelationship } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Skeleton } from '@school/ui/display';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { formatMarks, ordinal } from '@/features/assessment/shared';
import type { ReportCardData } from '@/features/assessment/types';

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-sm">
      <span className="w-32 shrink-0 text-muted-foreground print:text-neutral-500">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function pct(value: number | null) {
  if (value === null) return '—';
  return `${Number.isInteger(value) ? value : value.toFixed(2)}%`;
}

export default function ReportCardPage({ params }: { params: Promise<{ examId: string; studentId: string }> }) {
  const { examId, studentId } = use(params);
  const query = useQuery({
    queryKey: ['report-card', examId, studentId],
    queryFn: () => api.get<ReportCardData>(`/report-cards/${examId}/students/${studentId}`),
  });
  if (query.isLoading) return <Skeleton className="mx-auto h-[1000px] max-w-[210mm]" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Report card not available.'}</Alert>;
  const { organization, campus, exam, student, guardian, result, attendance, gradingScale } = query.data;
  const address = [campus.address?.line1, campus.address?.city].filter(Boolean).join(', ');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" asChild>
          <Link href={`/exams/${examId}?tab=results`}>
            <ArrowLeft /> Results
          </Link>
        </Button>
        <div className="flex items-center gap-3">
          <p className="hidden text-sm text-muted-foreground sm:block">Use “Save as PDF” in the print dialog to download.</p>
          <Button onClick={() => window.print()}>
            <Printer /> Print
          </Button>
        </div>
      </div>

      <article className="mx-auto max-w-[210mm] space-y-6 rounded-xl border bg-card p-8 text-card-foreground shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:text-black print:shadow-none">
        <header className="flex items-start gap-4 border-b pb-4">
          {organization.logoUrl && (
            <img src={organization.logoUrl} alt="" className="size-16 rounded object-contain" />
          )}
          <div className="flex-1">
            <h1 className="text-xl font-bold">{organization.name}</h1>
            <p className="text-sm">{campus.name}</p>
            <p className="text-xs text-muted-foreground print:text-neutral-500">
              {[address, campus.phone, campus.email].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold">Report card</p>
            <p className="text-sm">{exam.name}</p>
            <p className="text-xs text-muted-foreground print:text-neutral-500">
              {EXAM_TYPE_LABELS[exam.type]} · {exam.academicYear}
              {exam.session ? ` · ${exam.session}` : ''}
            </p>
          </div>
        </header>

        <section className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2 print:grid-cols-2">
          <InfoRow label="Student" value={`${student.firstName} ${student.lastName}`} />
          <InfoRow label="Admission no." value={student.admissionNumber} />
          <InfoRow label="Class" value={`${student.className} – ${student.sectionName}`} />
          <InfoRow label="Roll no." value={student.rollNumber ?? '—'} />
          <InfoRow label="Date of birth" value={formatDate(student.dateOfBirth)} />
          <InfoRow label="Gender" value={GENDER_LABELS[student.gender as Gender] ?? student.gender} />
          {guardian && (
            <InfoRow
              label={GUARDIAN_RELATIONSHIP_LABELS[guardian.relationship as GuardianRelationship] ?? 'Guardian'}
              value={`${guardian.guardian.firstName} ${guardian.guardian.lastName}`}
            />
          )}
          <InfoRow label="Exam dates" value={`${formatDate(exam.startDate)} – ${formatDate(exam.endDate)}`} />
        </section>

        <section>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-y bg-muted/50 text-left print:bg-neutral-100">
                <th className="px-2 py-2 font-semibold">Subject</th>
                <th className="px-2 py-2 text-right font-semibold">Max</th>
                <th className="px-2 py-2 text-right font-semibold">Pass</th>
                <th className="px-2 py-2 text-right font-semibold">Obtained</th>
                <th className="px-2 py-2 text-right font-semibold">%</th>
                <th className="px-2 py-2 font-semibold">Grade</th>
                <th className="px-2 py-2 font-semibold">Result</th>
              </tr>
            </thead>
            <tbody>
              {result.subjects.map((s) => (
                <tr key={s.paperId} className="border-b">
                  <td className="px-2 py-1.5">{s.subjectName}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatMarks(s.maxMarks)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatMarks(s.passMarks)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{s.isAbsent ? 'Absent' : formatMarks(s.obtained)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{s.isAbsent ? '—' : pct(s.percentage)}</td>
                  <td className="px-2 py-1.5">{s.grade ?? '—'}</td>
                  <td className={cn('px-2 py-1.5', !s.isPass && 'font-semibold text-destructive print:text-black')}>{s.isPass ? 'Pass' : 'Fail'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-b-2 font-semibold">
                <td className="px-2 py-2">Total</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatMarks(result.totalMax)}</td>
                <td />
                <td className="px-2 py-2 text-right tabular-nums">{formatMarks(result.totalObtained)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{pct(result.percentage)}</td>
                <td className="px-2 py-2">{result.grade ?? '—'}</td>
                <td className="px-2 py-2">{result.isPass ? 'Pass' : 'Fail'}</td>
              </tr>
            </tfoot>
          </table>
        </section>

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4">
          {[
            ['Percentage', pct(result.percentage)],
            ['Grade', `${result.grade ?? '—'}${result.gradePoint !== null ? ` (${result.gradePoint})` : ''}`],
            ['Section position', result.sectionRank ? `${ordinal(result.sectionRank)} of ${result.sectionSize}` : '—'],
            ['Class position', result.classRank ? `${ordinal(result.classRank)} of ${result.classSize}` : '—'],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border p-3 text-center">
              <p className="text-xs text-muted-foreground print:text-neutral-500">{label}</p>
              <p className="text-lg font-bold tabular-nums">{value}</p>
            </div>
          ))}
        </section>

        <section className="grid gap-4 sm:grid-cols-2 print:grid-cols-2">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">Overall result</h2>
            <p className={cn('text-2xl font-bold', result.isPass ? 'text-teal-600 print:text-black' : 'text-destructive print:text-black')}>{result.isPass ? 'Passed' : 'Not passed'}</p>
            {result.remark && <p className="text-sm">{result.remark}</p>}
            <p className="text-xs text-muted-foreground print:text-neutral-500">
              Passing requires every paper passed and at least {gradingScale.passingPercent}% overall.
            </p>
          </div>
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold">Attendance</h2>
            {attendance.countable > 0 ? (
              <>
                <p className="text-2xl font-bold tabular-nums">{pct(attendance.percentage)}</p>
                <p className="text-xs text-muted-foreground print:text-neutral-500">
                  {attendance.attended} of {attendance.countable} school days · {formatDate(attendance.from)} – {formatDate(attendance.to)}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No attendance recorded for this period.</p>
            )}
          </div>
        </section>

        <section>
          <h2 className="mb-1.5 text-sm font-semibold">Grading scale · {gradingScale.name}</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {gradingScale.bands.map((b) => (
              <span key={b.grade}>
                <strong>{b.grade}</strong> {b.minPercent}–{b.maxPercent}%{b.remark ? ` (${b.remark})` : ''}
              </span>
            ))}
          </div>
        </section>

        <footer className="grid grid-cols-3 gap-8 pt-12 text-center text-xs">
          {['Class teacher', 'Principal', 'Parent / guardian'].map((s) => (
            <div key={s} className="border-t pt-1.5">
              {s}
            </div>
          ))}
        </footer>
        <p className="text-center text-[10px] text-muted-foreground print:text-neutral-500">Results published {formatDate(result.publishedAt)}</p>
      </article>
    </div>
  );
}
