import { describe, expect, it } from 'vitest';
import { examCardToPdf, pdfText, renderReportCards, termCardToPdf, type ExamCard, type TermCard } from './report-card-pdf.js';

// Edge cases of the report-card PDF: a student with no marks at all, and text the built-in fonts cannot draw.

const base = {
  organization: { name: 'Demo School' },
  campus: { name: 'Main', address: null, phone: null, email: null },
  student: { firstName: 'Ayesha', lastName: 'Khan', admissionNumber: 'ADM-1', className: 'Grade 5', sectionName: 'A', rollNumber: null, dateOfBirth: '2015-12-31', gender: 'FEMALE' },
  guardian: null,
  attendance: { countable: 0, attended: 0, percentage: null, from: null, to: null },
  gradingScale: { name: 'Standard', passingPercent: 40, bands: [] },
};
const emptyResult = { subjects: [], totalMax: 0, totalObtained: 0, percentage: 0, grade: null, gradePoint: null, isPass: false, sectionRank: null, sectionSize: 0, classRank: null, classSize: 0, remark: null, publishedAt: '2026-12-31T19:00:00.000Z' };

const examCard = (result: object) =>
  ({ ...base, exam: { id: 'e', name: 'Final', type: 'FINAL', startDate: '2026-12-01', endDate: '2026-12-31', academicYear: '2026–27', session: null }, result: { ...emptyResult, ...result } }) as unknown as ExamCard;
const termCard = (result: object) =>
  ({ ...base, term: { id: 't', name: 'Annual result', academicYear: '2026–27', session: null }, coScholastic: [], result: { ...emptyResult, exams: [], ...result } }) as unknown as TermCard;

describe('report card PDF for a student with no marks', () => {
  it('maps an exam result without subjects to an empty table with dashes', () => {
    const card = examCardToPdf(examCard({}));
    expect(card.rows).toEqual([]);
    expect(card.summary).toEqual([
      ['Percentage', '0%'],
      ['Grade', '—'],
      ['Section position', '—'],
      ['Class position', '—'],
    ]);
    expect(card.attendance).toEqual(['—', 'No attendance recorded for this period.']);
    expect(card.info).toContainEqual(['Roll no.', '—']);
    // A calendar date is never shifted by the time zone: 31 Dec stays 31 Dec.
    expect(card.info).toContainEqual(['Date of birth', '31 Dec 2015']);
    expect(card.publishedAt).toBe('31 Dec 2026');
  });

  it('shows absent papers as Absent, not as zero', () => {
    const card = examCardToPdf(examCard({ subjects: [{ subjectName: 'Maths', maxMarks: 100, passMarks: 40, obtained: null, percentage: null, isAbsent: true, grade: null, isPass: false }] }));
    expect(card.rows[0]).toEqual({ cells: ['Maths', '100', '40', 'Absent', '—', '—', 'Fail'], failed: true });
  });

  it('maps a term result with no exams without dividing by zero', () => {
    const card = termCardToPdf(termCard({}));
    expect(card.columns.map((c) => c.label)).toEqual(['Subject', 'Weighted', 'Grade', 'Result']);
    expect(card.note).toBeNull();
    expect(card.footer).toEqual(['Overall', '0%', '—', 'Fail']);
  });

  it('still renders a one-page PDF', async () => {
    const pdf = await renderReportCards([examCardToPdf(examCard({})), termCardToPdf(termCard({}))], 'Report cards');
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBe(2);
  });
});

describe('pdfText', () => {
  it('keeps Latin-1 and Windows-1252 text, replaces the rest and control characters', () => {
    expect(pdfText('Zoë – “Ali” €5')).toBe('Zoë – “Ali” €5');
    expect(pdfText('عائشہ')).toBe('?????');
    expect(pdfText('a😀b')).toBe('a?b'); // one replacement per character, not per UTF-16 unit
    expect(pdfText('a\nb\tc\u007f')).toBe('a b c ');
    expect(pdfText(null)).toBe('');
    expect(pdfText(0)).toBe('0');
  });
});
