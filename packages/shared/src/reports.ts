import { EMPLOYEE_STATUS_LABELS, EMPLOYMENT_TYPE_LABELS } from './hr.js';
import { FEE_VOUCHER_STATUS_LABELS } from './finance.js';
import type { PermissionKey } from './permissions.js';
import { GENDER_LABELS, STUDENT_STATUS_LABELS } from './students.js';

export type ReportColumnType = 'text' | 'number' | 'date' | 'money' | 'percent';
export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
}
export interface ReportFilter {
  key: string;
  label: string;
  /** section → section picker; month → YYYY-MM; date → YYYY-MM-DD. */
  type: 'select' | 'section' | 'month' | 'date';
  options?: { value: string; label: string }[];
  required?: boolean;
}
export interface ReportDataset {
  key: string;
  label: string;
  description: string;
  /** The viewer needs this permission (at the campuses reported on) to run the dataset. */
  permission: PermissionKey;
  columns: ReportColumn[];
  filters: ReportFilter[];
}

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const text = (key: string, label: string): ReportColumn => ({ key, label, type: 'text' });

export const REPORT_DATASETS: readonly ReportDataset[] = [
  {
    key: 'students',
    label: 'Students',
    description: 'Student records with their class and section in the current academic year.',
    permission: 'students:view',
    columns: [
      text('admissionNumber', 'Admission no.'),
      text('name', 'Name'),
      text('gender', 'Gender'),
      { key: 'dateOfBirth', label: 'Date of birth', type: 'date' },
      text('status', 'Status'),
      text('campus', 'Campus'),
      text('className', 'Class'),
      text('section', 'Section'),
      { key: 'rollNumber', label: 'Roll no.', type: 'number' },
      { key: 'admissionDate', label: 'Admission date', type: 'date' },
      text('phone', 'Phone'),
      text('email', 'Email'),
    ],
    filters: [
      { key: 'sectionId', label: 'Section', type: 'section' },
      { key: 'status', label: 'Status', type: 'select', options: options(STUDENT_STATUS_LABELS) },
      { key: 'gender', label: 'Gender', type: 'select', options: options(GENDER_LABELS) },
    ],
  },
  {
    key: 'attendance',
    label: 'Student attendance summary',
    description: 'Daily attendance totals per student between two dates.',
    permission: 'student_attendance:view',
    columns: [
      text('admissionNumber', 'Admission no.'),
      text('name', 'Name'),
      text('section', 'Section'),
      { key: 'present', label: 'Present', type: 'number' },
      { key: 'absent', label: 'Absent', type: 'number' },
      { key: 'late', label: 'Late', type: 'number' },
      { key: 'halfDay', label: 'Half day', type: 'number' },
      { key: 'leave', label: 'Leave / excused', type: 'number' },
      { key: 'marked', label: 'Days marked', type: 'number' },
      { key: 'rate', label: 'Attendance', type: 'percent' },
    ],
    filters: [
      { key: 'from', label: 'From', type: 'date', required: true },
      { key: 'to', label: 'To', type: 'date', required: true },
      { key: 'sectionId', label: 'Section', type: 'section' },
    ],
  },
  {
    key: 'fee_vouchers',
    label: 'Fee vouchers',
    description: 'Vouchers with amounts billed, paid and outstanding.',
    permission: 'fees:view',
    columns: [
      text('number', 'Voucher no.'),
      text('admissionNumber', 'Admission no.'),
      text('student', 'Student'),
      text('section', 'Section'),
      text('period', 'Month'),
      { key: 'dueDate', label: 'Due date', type: 'date' },
      { key: 'netAmount', label: 'Billed', type: 'money' },
      { key: 'fines', label: 'Fines', type: 'money' },
      { key: 'paid', label: 'Paid', type: 'money' },
      { key: 'balance', label: 'Outstanding', type: 'money' },
      text('status', 'Status'),
    ],
    filters: [
      { key: 'period', label: 'Month', type: 'month' },
      { key: 'status', label: 'Status', type: 'select', options: options(FEE_VOUCHER_STATUS_LABELS) },
      { key: 'sectionId', label: 'Section', type: 'section' },
    ],
  },
  {
    key: 'employees',
    label: 'Employees',
    description: 'Staff directory. Salaries are not included.',
    permission: 'employees:view',
    columns: [
      text('employeeNumber', 'Employee no.'),
      text('name', 'Name'),
      text('designation', 'Designation'),
      text('department', 'Department'),
      text('campus', 'Campus'),
      text('employmentType', 'Employment type'),
      text('status', 'Status'),
      { key: 'joinDate', label: 'Joined', type: 'date' },
      text('phone', 'Phone'),
      text('email', 'Email'),
    ],
    filters: [
      { key: 'status', label: 'Status', type: 'select', options: options(EMPLOYEE_STATUS_LABELS) },
      { key: 'employmentType', label: 'Employment type', type: 'select', options: options(EMPLOYMENT_TYPE_LABELS) },
    ],
  },
  {
    key: 'exam_results',
    label: 'Exam results',
    description: 'Published results for the current academic year (withdrawn publications are left out).',
    permission: 'results:view',
    columns: [
      text('exam', 'Exam'),
      text('admissionNumber', 'Admission no.'),
      text('name', 'Name'),
      text('section', 'Section'),
      { key: 'percentage', label: 'Percentage', type: 'percent' },
      text('grade', 'Grade'),
      text('result', 'Result'),
      { key: 'sectionRank', label: 'Section rank', type: 'number' },
    ],
    filters: [{ key: 'sectionId', label: 'Section', type: 'section' }],
  },
];

export const REPORT_DATASET_KEYS = ['students', 'attendance', 'fee_vouchers', 'employees', 'exam_results'] as const;
export type ReportDatasetKey = (typeof REPORT_DATASET_KEYS)[number];
export const REPORT_ROW_LIMIT = 5000;

export function reportDataset(key: string): ReportDataset | undefined {
  return REPORT_DATASETS.find((d) => d.key === key);
}

/** One CSV cell. Text that a spreadsheet would run as a formula is prefixed with an apostrophe. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  // Report cells are primitives; anything else would print as "[object Object]".
  const cell: string | number | boolean = value as string | number | boolean;
  let s = String(cell);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole CSV file: a UTF-8 BOM (so Excel reads the encoding), `csvCell` cells, CRLF line ends and a final CRLF. */
export function csvDocument(rows: readonly (readonly unknown[])[]): string {
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
