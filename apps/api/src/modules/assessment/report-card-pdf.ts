import PDFDocument from 'pdfkit';
import {
  EXAM_TYPE_LABELS,
  GENDER_LABELS,
  GUARDIAN_RELATIONSHIP_LABELS,
  type CoScholasticEntry,
} from '@school/shared';
import type { ResultsService } from './results.service.js';
import type { TermResultsService } from './term-results.service.js';

/**
 * Server-side report-card PDFs, drawn with PDFKit (pure JavaScript, no browser, no native code) using the
 * built-in Helvetica fonts. One A4 page per student, with the same content as the printable page: school,
 * student, subject table, summary, attendance, co-scholastic grades (term results), grading scale and signatures.
 *
 * Built-in PDF fonts cover Western European text (Windows-1252); other characters are replaced by "?".
 * The organization logo is not drawn (it would have to be fetched from a URL on the server).
 */

export type ExamCard = Awaited<ReturnType<ResultsService['reportCards']>>[number];
export type TermCard = Awaited<ReturnType<TermResultsService['reportCards']>>[number];

export const PDF_TYPE = 'application/pdf';

interface Column {
  label: string;
  /** Share of the table width. */
  width: number;
  align?: 'left' | 'right';
}

/** One card, independent of whether it is an exam or a term result. */
interface PdfCard {
  organization: string;
  campus: string;
  contact: string;
  title: string;
  subtitle: string;
  info: [string, string][];
  columns: Column[];
  rows: { cells: string[]; failed: boolean }[];
  footer: string[];
  note: string | null;
  summary: [string, string][];
  passed: boolean;
  remark: string | null;
  passRule: string;
  attendance: [string, string];
  coScholastic: CoScholasticEntry[];
  scale: string;
  publishedAt: string;
}

// ── Text helpers ─────────────────────────────────────────────────────────────

const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

/** Keep only what the built-in fonts can draw. */
export function pdfText(value: string | number | null | undefined): string {
  return Array.from(String(value ?? '').normalize('NFC'))
    .map((c) => {
      const code = c.codePointAt(0)!;
      if (code < 32 || code === 127) return ' ';
      return code <= 255 || WIN_ANSI_EXTRA.includes(c) ? c : '?';
    })
    .join('');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-27" or an ISO timestamp → "27 Dec 2026" (calendar dates never shift a day). */
function date(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const iso = value instanceof Date ? value.toISOString() : value;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
const marks = (v: number | null | undefined) => (v === null || v === undefined ? '—' : Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2))));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Number.isInteger(v) ? v : v.toFixed(2)}%`);
function ordinal(n: number | null): string {
  if (n === null) return '—';
  const mod100 = n % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

// ── Mapping the report-card data ─────────────────────────────────────────────

type CommonCard = Pick<ExamCard, 'organization' | 'campus' | 'student' | 'guardian' | 'attendance' | 'gradingScale'>;

function common(card: CommonCard) {
  const { campus, student, guardian, attendance, gradingScale } = card;
  const address = campus.address as { line1?: string | null; city?: string | null } | null;
  const info: [string, string][] = [
    ['Student', `${student.firstName} ${student.lastName}`],
    ['Admission no.', student.admissionNumber],
    ['Class', `${student.className} – ${student.sectionName}`],
    ['Roll no.', student.rollNumber === null ? '—' : String(student.rollNumber)],
    ['Date of birth', date(student.dateOfBirth)],
    ['Gender', GENDER_LABELS[student.gender] ?? student.gender],
  ];
  if (guardian) info.push([GUARDIAN_RELATIONSHIP_LABELS[guardian.relationship] ?? 'Guardian', `${guardian.guardian.firstName} ${guardian.guardian.lastName}`]);
  const attendanceLine: [string, string] =
    attendance.countable > 0
      ? [pct(attendance.percentage), `${attendance.attended} of ${attendance.countable} school days · ${date(attendance.from)} – ${date(attendance.to)}`]
      : ['—', 'No attendance recorded for this period.'];
  return {
    organization: card.organization.name,
    campus: campus.name,
    contact: [address?.line1, address?.city, campus.phone, campus.email].filter(Boolean).join(' · '),
    info,
    attendance: attendanceLine,
    scale: `Grading scale · ${gradingScale.name}: ${gradingScale.bands.map((b) => `${b.grade} ${b.minPercent}–${b.maxPercent}%${b.remark ? ` (${b.remark})` : ''}`).join('   ')}`,
    passRuleSuffix: ` and at least ${gradingScale.passingPercent}% overall.`,
  };
}

function summary(r: { percentage: number; grade: string | null; gradePoint: number | null; sectionRank: number | null; sectionSize: number; classRank: number | null; classSize: number }): [string, string][] {
  return [
    ['Percentage', pct(r.percentage)],
    ['Grade', `${r.grade ?? '—'}${r.gradePoint !== null ? ` (${r.gradePoint})` : ''}`],
    ['Section position', r.sectionRank ? `${ordinal(r.sectionRank)} of ${r.sectionSize}` : '—'],
    ['Class position', r.classRank ? `${ordinal(r.classRank)} of ${r.classSize}` : '—'],
  ];
}

export function examCardToPdf(card: ExamCard): PdfCard {
  const c = common(card);
  const { exam, result } = card;
  return {
    ...c,
    title: exam.name,
    subtitle: `${EXAM_TYPE_LABELS[exam.type]} · ${exam.academicYear}${exam.session ? ` · ${exam.session}` : ''}`,
    info: [...c.info, ['Exam dates', `${date(exam.startDate)} – ${date(exam.endDate)}`]],
    columns: [
      { label: 'Subject', width: 0.34 },
      { label: 'Max', width: 0.1, align: 'right' },
      { label: 'Pass', width: 0.1, align: 'right' },
      { label: 'Obtained', width: 0.13, align: 'right' },
      { label: '%', width: 0.11, align: 'right' },
      { label: 'Grade', width: 0.11 },
      { label: 'Result', width: 0.11 },
    ],
    rows: result.subjects.map((s) => ({
      cells: [s.subjectName, marks(s.maxMarks), marks(s.passMarks), s.isAbsent ? 'Absent' : marks(s.obtained), s.isAbsent ? '—' : pct(s.percentage), s.grade ?? '—', s.isPass ? 'Pass' : 'Fail'],
      failed: !s.isPass,
    })),
    footer: ['Total', marks(result.totalMax), '', marks(result.totalObtained), pct(result.percentage), result.grade ?? '—', result.isPass ? 'Pass' : 'Fail'],
    note: null,
    summary: summary(result),
    passed: result.isPass,
    remark: result.remark,
    passRule: `Passing requires every paper passed${c.passRuleSuffix}`,
    coScholastic: [],
    publishedAt: date(result.publishedAt),
  };
}

export function termCardToPdf(card: TermCard): PdfCard {
  const c = common(card);
  const { term, result } = card;
  const share = 0.4 / Math.max(1, result.exams.length);
  const missing = result.exams.filter((e) => e.percentage === null);
  return {
    ...c,
    title: term.name,
    subtitle: `${term.academicYear}${term.session ? ` · ${term.session}` : ''}`,
    info: [...c.info, ['Made up of', result.exams.map((e) => `${e.name} ${e.weight}%`).join(' + ')]],
    columns: [
      { label: 'Subject', width: 0.27 },
      ...result.exams.map((e): Column => ({ label: `${e.name} (${e.weight}%)`, width: share, align: 'right' })),
      { label: 'Weighted', width: 0.13, align: 'right' },
      { label: 'Grade', width: 0.1 },
      { label: 'Result', width: 0.1 },
    ],
    rows: result.subjects.map((s) => ({
      cells: [s.subjectName, ...s.exams.map((e) => (!e ? '—' : e.isAbsent ? 'Absent' : `${marks(e.obtained)}/${marks(e.maxMarks)}`)), pct(s.percentage), s.grade ?? '—', s.isPass ? 'Pass' : 'Fail'],
      failed: !s.isPass,
    })),
    footer: ['Overall', ...result.exams.map((e) => pct(e.percentage)), pct(result.percentage), result.grade ?? '—', result.isPass ? 'Pass' : 'Fail'],
    note: missing.length ? `No result in ${missing.map((e) => e.name).join(' or ')}, so the other exams count for the whole result and no position is given.` : null,
    summary: summary(result),
    passed: result.isPass,
    remark: result.remark,
    passRule: `Passing requires every subject to reach its pass mark${c.passRuleSuffix}`,
    coScholastic: card.coScholastic,
    publishedAt: date(result.publishedAt),
  };
}

// ── Drawing ──────────────────────────────────────────────────────────────────

const PAGE = { width: 595.28, height: 841.89, margin: 36 };
const INNER = PAGE.width - PAGE.margin * 2;
const MUTED = '#555555';
const RULE = '#bbbbbb';

type Doc = InstanceType<typeof PDFDocument>;

/** Cut a string to fit a width, ending with "…". */
function fit(doc: Doc, text: string, width: number): string {
  let t = pdfText(text);
  if (doc.widthOfString(t) <= width) return t;
  while (t.length > 1 && doc.widthOfString(`${t}…`) > width) t = t.slice(0, -1);
  return `${t}…`;
}

function cell(doc: Doc, text: string, x: number, y: number, width: number, align: 'left' | 'right' = 'left') {
  doc.text(fit(doc, text, width - 4), x + 2, y, { width: width - 4, align, lineBreak: false });
}

function table(doc: Doc, y: number, columns: Column[], rows: { cells: string[]; failed?: boolean }[], footer: string[] | null, rowHeight: number, fontSize: number): number {
  const widths = columns.map((c) => c.width * INNER);
  const draw = (cells: string[], top: number, bold: boolean) => {
    let x = PAGE.margin;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    cells.forEach((text, i) => {
      cell(doc, text, x, top + (rowHeight - fontSize) / 2, widths[i]!, columns[i]?.align);
      x += widths[i]!;
    });
  };
  doc.rect(PAGE.margin, y, INNER, rowHeight).fill('#eeeeee').fillColor('black');
  draw(
    columns.map((c) => c.label),
    y,
    true,
  );
  y += rowHeight;
  for (const r of rows) {
    draw(r.cells, y, !!r.failed);
    y += rowHeight;
    doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + INNER, y).lineWidth(0.5).strokeColor(RULE).stroke();
  }
  if (footer) {
    draw(footer, y, true);
    y += rowHeight;
    doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + INNER, y).lineWidth(1).strokeColor('black').stroke();
  }
  return y;
}

function drawCard(doc: Doc, card: PdfCard) {
  doc.addPage({ size: 'A4', margin: 0 });
  let y = PAGE.margin;

  // Header: school on the left, the card's title on the right.
  doc.fillColor('black').font('Helvetica-Bold').fontSize(15);
  cell(doc, card.organization, PAGE.margin - 2, y, INNER * 0.6);
  doc.font('Helvetica-Bold').fontSize(13);
  cell(doc, 'Report card', PAGE.margin + INNER * 0.6, y, INNER * 0.4 + 2, 'right');
  doc.font('Helvetica').fontSize(10);
  cell(doc, card.campus, PAGE.margin - 2, y + 19, INNER * 0.6);
  cell(doc, card.title, PAGE.margin + INNER * 0.6, y + 17, INNER * 0.4 + 2, 'right');
  doc.fontSize(8).fillColor(MUTED);
  cell(doc, card.contact, PAGE.margin - 2, y + 33, INNER * 0.6);
  cell(doc, card.subtitle, PAGE.margin + INNER * 0.6, y + 31, INNER * 0.4 + 2, 'right');
  doc.fillColor('black');
  y += 48;
  doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + INNER, y).lineWidth(1).strokeColor(RULE).stroke();
  y += 10;

  // Student details in two columns.
  const half = INNER / 2;
  card.info.forEach(([label, value], i) => {
    const x = PAGE.margin + (i % 2) * half;
    const top = y + Math.floor(i / 2) * 14;
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    cell(doc, label, x - 2, top, 82);
    doc.font('Helvetica-Bold').fillColor('black');
    cell(doc, value, x + 80, top, half - 84);
  });
  y += Math.ceil(card.info.length / 2) * 14 + 10;

  // Rows share the space left on the page, so every card fits on one page.
  const tableRows = card.rows.length + 2 + (card.coScholastic.length ? card.coScholastic.length + 1 : 0);
  const fixed = 330 + (card.note ? 14 : 0) + (card.coScholastic.length ? 26 : 0);
  const rowHeight = Math.max(10, Math.min(17, (PAGE.height - PAGE.margin * 2 - (y - PAGE.margin) - fixed) / tableRows));
  const fontSize = Math.min(9, rowHeight - 3);
  y = table(doc, y, card.columns, card.rows, card.footer, rowHeight, fontSize);
  if (card.note) {
    doc.font('Helvetica').fontSize(8).fillColor('black');
    cell(doc, card.note, PAGE.margin - 2, y + 4, INNER + 4);
    y += 14;
  }
  y += 12;

  // Summary boxes.
  const box = (INNER - 3 * 8) / 4;
  card.summary.forEach(([label, value], i) => {
    const x = PAGE.margin + i * (box + 8);
    doc.roundedRect(x, y, box, 40, 4).lineWidth(0.75).strokeColor(RULE).stroke();
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
    cell(doc, label, x, y + 7, box, 'left');
    doc.font('Helvetica-Bold').fontSize(13).fillColor('black');
    cell(doc, value, x, y + 20, box, 'left');
  });
  y += 52;

  // Overall result and attendance.
  doc.font('Helvetica-Bold').fontSize(9).fillColor('black');
  cell(doc, 'Overall result', PAGE.margin - 2, y, half);
  cell(doc, 'Attendance', PAGE.margin + half - 2, y, half);
  doc.fontSize(16);
  cell(doc, card.passed ? 'Passed' : 'Not passed', PAGE.margin - 2, y + 13, half);
  cell(doc, card.attendance[0], PAGE.margin + half - 2, y + 13, half);
  doc.font('Helvetica').fontSize(8);
  if (card.remark) cell(doc, card.remark, PAGE.margin - 2, y + 33, half);
  doc.fillColor(MUTED);
  cell(doc, card.passRule, PAGE.margin - 2, y + (card.remark ? 45 : 33), half);
  cell(doc, card.attendance[1], PAGE.margin + half - 2, y + 33, half);
  doc.fillColor('black');
  y += 62;

  // Co-scholastic grades: their own table, never part of the percentage.
  if (card.coScholastic.length) {
    doc.font('Helvetica-Bold').fontSize(9);
    cell(doc, 'Co-scholastic areas', PAGE.margin - 2, y, INNER);
    y += 14;
    y = table(
      doc,
      y,
      [{ label: 'Area', width: 0.3 }, { label: 'Grade', width: 0.12 }, { label: 'Descriptor', width: 0.28 }, { label: 'Remarks', width: 0.3 }],
      card.coScholastic.map((e) => ({ cells: [e.area, e.grade, e.descriptor ?? '—', e.remarks ?? ''] })),
      null,
      rowHeight,
      fontSize,
    );
    y += 12;
  }

  // Grading scale (wrapped over at most three lines).
  doc.font('Helvetica').fontSize(7.5).fillColor('black');
  doc.text(pdfText(card.scale), PAGE.margin, y, { width: INNER, height: 30, ellipsis: true });

  // Signatures and publication date at the foot of the page.
  const foot = PAGE.height - PAGE.margin - 34;
  const sig = (INNER - 2 * 30) / 3;
  ['Class teacher', 'Principal', 'Parent / guardian'].forEach((label, i) => {
    const x = PAGE.margin + i * (sig + 30);
    doc.moveTo(x, foot).lineTo(x + sig, foot).lineWidth(0.75).strokeColor(RULE).stroke();
    doc.font('Helvetica').fontSize(8).fillColor('black');
    cell(doc, label, x, foot + 4, sig, 'left');
  });
  doc.fontSize(7).fillColor(MUTED);
  doc.text(pdfText(`Results published ${card.publishedAt}`), PAGE.margin, foot + 22, { width: INNER, align: 'center', lineBreak: false });
  doc.fillColor('black');
}

/** One PDF with one page per card. */
export function renderReportCards(cards: PdfCard[], title: string): Promise<Buffer> {
  const doc = new PDFDocument({ autoFirstPage: false, size: 'A4', margin: 0, info: { Title: pdfText(title), Creator: 'EduNexus' } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  for (const card of cards) drawCard(doc, card);
  doc.end();
  return done;
}
