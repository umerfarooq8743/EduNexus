'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileDown, Printer } from 'lucide-react';
import { toast } from 'sonner';
import {
  EXAM_TYPE_LABELS,
  GENDER_LABELS,
  GUARDIAN_RELATIONSHIP_LABELS,
  type Gender,
  type GuardianRelationship,
} from '@school/shared';
import { Button } from '@school/ui/button';
import { cn } from '@school/ui/lib/utils';
import { downloadFile } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { formatMarks, ordinal } from './shared';
import type { ReportCardData, TermReportCardData } from './types';

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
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

type CardBase = Omit<ReportCardData, 'exam' | 'result'> & {
  result: Omit<ReportCardData['result'], 'subjects' | 'totalObtained' | 'totalMax'>;
};

/** The page shared by exam and term report cards: school, student, subject table, summary, attendance, signatures. */
function CardPage({
  card,
  title,
  subtitle,
  details,
  table,
  passRule,
  extra,
}: {
  card: CardBase;
  title: string;
  subtitle: string;
  details: ReactNode;
  table: ReactNode;
  passRule: string;
  /** Shown after the academic summary, e.g. co-scholastic grades. */
  extra?: ReactNode;
}) {
  const { organization, campus, student, guardian, result, attendance, gradingScale } = card;
  const address = [campus.address?.line1, campus.address?.city].filter(Boolean).join(', ');
  return (
    <article className="mx-auto break-after-page last:break-after-auto max-w-[210mm] space-y-6 rounded-xl border bg-card p-8 text-card-foreground shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:text-black print:shadow-none">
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
          <p className="text-sm">{title}</p>
          <p className="text-xs text-muted-foreground print:text-neutral-500">{subtitle}</p>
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
            label={
              GUARDIAN_RELATIONSHIP_LABELS[guardian.relationship as GuardianRelationship] ??
              'Guardian'
            }
            value={`${guardian.guardian.firstName} ${guardian.guardian.lastName}`}
          />
        )}
        {details}
      </section>

      {table}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4">
        {[
          ['Percentage', pct(result.percentage)],
          [
            'Grade',
            `${result.grade ?? '—'}${result.gradePoint !== null ? ` (${result.gradePoint})` : ''}`,
          ],
          [
            'Section position',
            result.sectionRank ? `${ordinal(result.sectionRank)} of ${result.sectionSize}` : '—',
          ],
          [
            'Class position',
            result.classRank ? `${ordinal(result.classRank)} of ${result.classSize}` : '—',
          ],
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
          <p
            className={cn(
              'text-2xl font-bold',
              result.isPass
                ? 'text-teal-600 print:text-black'
                : 'text-destructive print:text-black',
            )}
          >
            {result.isPass ? 'Passed' : 'Not passed'}
          </p>
          {result.remark && <p className="text-sm">{result.remark}</p>}
          <p className="text-xs text-muted-foreground print:text-neutral-500">
            {passRule} and at least {gradingScale.passingPercent}% overall.
          </p>
        </div>
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold">Attendance</h2>
          {attendance.countable > 0 ? (
            <>
              <p className="text-2xl font-bold tabular-nums">{pct(attendance.percentage)}</p>
              <p className="text-xs text-muted-foreground print:text-neutral-500">
                {attendance.attended} of {attendance.countable} school days ·{' '}
                {formatDate(attendance.from)} – {formatDate(attendance.to)}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No attendance recorded for this period.</p>
          )}
        </div>
      </section>

      {extra}

      <section>
        <h2 className="mb-1.5 text-sm font-semibold">Grading scale · {gradingScale.name}</h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {gradingScale.bands.map((b) => (
            <span key={b.grade}>
              <strong>{b.grade}</strong> {b.minPercent}–{b.maxPercent}%
              {b.remark ? ` (${b.remark})` : ''}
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
      <p className="text-center text-[10px] text-muted-foreground print:text-neutral-500">
        Results published {formatDate(result.publishedAt)}
      </p>
    </article>
  );
}

export function ExamReportCard({ card }: { card: ReportCardData }) {
  const { exam, result } = card;
  return (
    <CardPage
      card={card}
      title={exam.name}
      subtitle={`${EXAM_TYPE_LABELS[exam.type]} · ${exam.academicYear}${exam.session ? ` · ${exam.session}` : ''}`}
      details={
        <InfoRow
          label="Exam dates"
          value={`${formatDate(exam.startDate)} – ${formatDate(exam.endDate)}`}
        />
      }
      passRule="Passing requires every paper passed"
      table={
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
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {formatMarks(s.passMarks)}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {s.isAbsent ? 'Absent' : formatMarks(s.obtained)}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {s.isAbsent ? '—' : pct(s.percentage)}
                  </td>
                  <td className="px-2 py-1.5">{s.grade ?? '—'}</td>
                  <td
                    className={cn(
                      'px-2 py-1.5',
                      !s.isPass && 'font-semibold text-destructive print:text-black',
                    )}
                  >
                    {s.isPass ? 'Pass' : 'Fail'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-b-2 font-semibold">
                <td className="px-2 py-2">Total</td>
                <td className="px-2 py-2 text-right tabular-nums">
                  {formatMarks(result.totalMax)}
                </td>
                <td />
                <td className="px-2 py-2 text-right tabular-nums">
                  {formatMarks(result.totalObtained)}
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{pct(result.percentage)}</td>
                <td className="px-2 py-2">{result.grade ?? '—'}</td>
                <td className="px-2 py-2">{result.isPass ? 'Pass' : 'Fail'}</td>
              </tr>
            </tfoot>
          </table>
        </section>
      }
    />
  );
}

/** Several exams combined: one column per exam with its weight, then the weighted result. */
export function TermReportCard({ card }: { card: TermReportCardData }) {
  const { term, result } = card;
  const missing = result.exams.filter((e) => e.percentage === null);
  return (
    <CardPage
      card={card}
      title={term.name}
      subtitle={`${term.academicYear}${term.session ? ` · ${term.session}` : ''}`}
      details={
        <InfoRow
          label="Made up of"
          value={result.exams.map((e) => `${e.name} ${e.weight}%`).join(' + ')}
        />
      }
      passRule="Passing requires every subject to reach its pass mark"
      extra={<CoScholasticSection entries={card.coScholastic} />}
      table={
        <section className="space-y-2">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-y bg-muted/50 text-left print:bg-neutral-100">
                <th className="px-2 py-2 font-semibold">Subject</th>
                {result.exams.map((e) => (
                  <th key={e.examId} className="px-2 py-2 text-right font-semibold">
                    {e.name} <span className="font-normal">({e.weight}%)</span>
                  </th>
                ))}
                <th className="px-2 py-2 text-right font-semibold">Weighted</th>
                <th className="px-2 py-2 font-semibold">Grade</th>
                <th className="px-2 py-2 font-semibold">Result</th>
              </tr>
            </thead>
            <tbody>
              {result.subjects.map((s) => (
                <tr key={s.subjectId} className="border-b">
                  <td className="px-2 py-1.5">{s.subjectName}</td>
                  {s.exams.map((e, i) => (
                    <td
                      key={result.exams[i]!.examId}
                      className="px-2 py-1.5 text-right tabular-nums"
                    >
                      {!e
                        ? '—'
                        : e.isAbsent
                          ? 'Absent'
                          : `${formatMarks(e.obtained)}/${formatMarks(e.maxMarks)}`}
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right font-medium tabular-nums">
                    {pct(s.percentage)}
                  </td>
                  <td className="px-2 py-1.5">{s.grade ?? '—'}</td>
                  <td
                    className={cn(
                      'px-2 py-1.5',
                      !s.isPass && 'font-semibold text-destructive print:text-black',
                    )}
                  >
                    {s.isPass ? 'Pass' : 'Fail'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-b-2 font-semibold">
                <td className="px-2 py-2">Overall</td>
                {result.exams.map((e) => (
                  <td key={e.examId} className="px-2 py-2 text-right tabular-nums">
                    {pct(e.percentage)}
                  </td>
                ))}
                <td className="px-2 py-2 text-right tabular-nums">{pct(result.percentage)}</td>
                <td className="px-2 py-2">{result.grade ?? '—'}</td>
                <td className="px-2 py-2">{result.isPass ? 'Pass' : 'Fail'}</td>
              </tr>
            </tfoot>
          </table>
          {missing.length > 0 && (
            <p className="text-xs">
              No result in {missing.map((e) => e.name).join(' or ')}, so the other exams count for
              the whole result and no position is given.
            </p>
          )}
        </section>
      }
    />
  );
}

/** Co-scholastic grades: reported on their own, never part of the percentage, grade or position. */
function CoScholasticSection({ entries }: { entries: TermReportCardData['coScholastic'] }) {
  if (!entries?.length) return null;
  return (
    <section className="space-y-1.5">
      <h2 className="text-sm font-semibold">Co-scholastic areas</h2>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-y bg-muted/50 text-left print:bg-neutral-100">
            <th className="px-2 py-1.5 font-semibold">Area</th>
            <th className="px-2 py-1.5 font-semibold">Grade</th>
            <th className="px-2 py-1.5 font-semibold">Remarks</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.area} className="border-b">
              <td className="px-2 py-1.5">{e.area}</td>
              <td className="px-2 py-1.5">
                <strong>{e.grade}</strong>
                {e.descriptor ? ` – ${e.descriptor}` : ''}
              </td>
              <td className="px-2 py-1.5">{e.remarks ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground print:text-neutral-500">Co-scholastic grades are not counted in the percentage, grade or position.</p>
    </section>
  );
}

/** Back link, PDF download and print buttons above one or more cards. Each card starts on a new page when printed. */
export function ReportCardsScreen({
  back,
  backLabel,
  count,
  pdf,
  children,
}: {
  back: string;
  backLabel: string;
  count: number;
  /** Where the server-made PDF of the same cards comes from (POST), with the body naming the student or section. */
  pdf?: { path: string; body: { studentId?: string; sectionId?: string }; fileName: string };
  children: ReactNode;
}) {
  const { canAny } = useSession();
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    if (!pdf) return;
    setDownloading(true);
    try {
      await downloadFile(pdf.path, pdf.body, pdf.fileName);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The PDF could not be made.');
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" asChild>
          <Link href={back}>
            <ArrowLeft /> {backLabel}
          </Link>
        </Button>
        <div className="flex items-center gap-3">
          {pdf && canAny('report_cards:download') && count > 0 && (
            <Button variant="outline" onClick={download} loading={downloading}>
              <FileDown /> {count > 1 ? `Download PDF (${count} pages)` : 'Download PDF'}
            </Button>
          )}
          <Button onClick={() => window.print()}>
            <Printer /> {count > 1 ? `Print all ${count}` : 'Print'}
          </Button>
        </div>
      </div>
      {children}
    </div>
  );
}
