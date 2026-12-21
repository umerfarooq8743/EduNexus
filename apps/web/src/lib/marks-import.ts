import { csvCell } from '@school/shared';
import { guessMapping, parseCsv, toCsv } from './csv';

export interface MarksImportStudent {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  rollNumber: number | null;
}
export interface ImportedMark {
  studentId: string;
  /** Marks as typed; empty when absent. */
  marks: string;
  absent: boolean;
  /** null = the file has no remark for this student, so the current one stays. */
  remarks: string | null;
}
export interface MarksImportResult {
  marks: ImportedMark[];
  /** Rows left empty in the file; those students keep what is on screen. */
  blank: number;
  errors: string[];
}

const COLUMNS = {
  admissionNumber: ['admission no', 'admission no.', 'adm no', 'registration no', 'student id'],
  marks: ['marks obtained', 'obtained', 'score'],
  absent: ['is absent'],
  remarks: ['remark', 'comment', 'comments'],
} as const;
const YES = new Set(['yes', 'y', 'true', '1', 'x', 'absent', 'ab', 'a']);
const ABSENT_MARK = new Set(['absent', 'ab', 'a', 'abs']);
/** Undo the apostrophe the template puts before text that a spreadsheet would run as a formula. */
const unguard = (v: string) => v.replace(/^'(?=[=+\-@])/, '');

/**
 * Read marks for one mark sheet from CSV text. Students are matched by admission number. Any problem is
 * reported with its line, and the caller applies nothing until the file is clean.
 */
export function readMarksCsv(text: string, students: readonly MarksImportStudent[], maxMarks: number): MarksImportResult {
  const [headers, ...rows] = parseCsv(text);
  const result: MarksImportResult = { marks: [], blank: 0, errors: [] };
  if (!headers) return { ...result, errors: ['The file is empty.'] };
  const col = guessMapping(headers, COLUMNS);
  if (col.admissionNumber < 0) result.errors.push('There is no “Admission no.” column.');
  if (col.marks < 0) result.errors.push('There is no “Marks” column.');
  if (result.errors.length) return result;
  if (!rows.length) return { ...result, errors: ['The file has no students.'] };
  const byNumber = new Map(students.map((s) => [s.admissionNumber.trim().toLowerCase(), s]));
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const cell = (index: number) => (index >= 0 ? (row[index] ?? '').trim() : '');
    const number = unguard(cell(col.admissionNumber));
    const at = `Row ${i + 2}${number ? ` (${number})` : ''}`;
    if (!number) return void result.errors.push(`${at}: the admission number is missing.`);
    const student = byNumber.get(number.toLowerCase());
    if (!student) return void result.errors.push(`${at}: no student with this admission number is on this mark sheet.`);
    if (seen.has(student.id)) return void result.errors.push(`${at}: this student appears more than once.`);
    seen.add(student.id);
    const value = cell(col.marks);
    const markedAbsent = YES.has(cell(col.absent).toLowerCase());
    const isNumber = /^\d+(\.\d{1,2})?$/.test(value);
    const absent = markedAbsent || ABSENT_MARK.has(value.toLowerCase());
    if (markedAbsent && isNumber) return void result.errors.push(`${at}: marked absent but also has marks.`);
    if (!absent && value === '') return void result.blank++;
    if (!absent && !isNumber) return void result.errors.push(`${at}: “${value}” isn’t a number with up to 2 decimals.`);
    if (!absent && Number(value) > maxMarks) return void result.errors.push(`${at}: ${value} is more than the maximum of ${maxMarks}.`);
    const remarks = unguard(cell(col.remarks));
    if (remarks.length > 300) return void result.errors.push(`${at}: the remark is longer than 300 characters.`);
    result.marks.push({ studentId: student.id, marks: absent ? '' : value, absent, remarks: remarks || null });
  });
  if (!result.errors.length && !result.marks.length) result.errors.push('The Marks column is empty.');
  return result;
}

/** A CSV with this section's students and any marks already entered, ready to fill in. */
export function marksTemplate(students: readonly MarksImportStudent[], rows: Record<string, { marks: string; absent: boolean; remarks: string }>): string {
  // `csvCell` guards against formulas and quotes the cell.
  const lines = students.map((s) => {
    const r = rows[s.id];
    return [s.rollNumber, s.admissionNumber, `${s.firstName} ${s.lastName}`, r?.absent ? '' : (r?.marks ?? ''), r?.absent ? 'Yes' : '', r?.remarks ?? ''].map(csvCell).join(',');
  });
  return [toCsv([['Roll no.', 'Admission no.', 'Student', 'Marks', 'Absent', 'Remarks']]), ...lines].join('\r\n');
}
