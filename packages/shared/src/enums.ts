/**
 * Domain enums shared by the API (mirrored in the Prisma schema) and the UI.
 * Each enum has a label map — the UI must never render raw enum values.
 */

export const USER_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  INVITED: 'Invitation pending',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  DEACTIVATED: 'Deactivated',
};

export const ORGANIZATION_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];
export const ORGANIZATION_STATUS_LABELS: Record<OrganizationStatus, string> = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  ARCHIVED: 'Archived',
};

export const CAMPUS_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type CampusStatus = (typeof CAMPUS_STATUSES)[number];
export const CAMPUS_STATUS_LABELS: Record<CampusStatus, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
};

export const ROLE_SCOPES = ['ORGANIZATION', 'CAMPUS'] as const;
export const ROLE_SCOPE_LABELS: Record<(typeof ROLE_SCOPES)[number], string> = {
  ORGANIZATION: 'All campuses',
  CAMPUS: 'Specific campus',
};

/** Generic, configurable lookup lists (master data without bespoke fields). */
export const LOOKUP_TYPES = [
  'EMPLOYEE_TYPE',
  'EXAM_TYPE',
  'DOCUMENT_CATEGORY',
  'ADMISSION_CATEGORY',
  'ROOM_CATEGORY',
  'FEE_CATEGORY',
  'PAYMENT_METHOD',
  'ATTENDANCE_TYPE',
] as const;
export type LookupType = (typeof LOOKUP_TYPES)[number];
export const LOOKUP_TYPE_LABELS: Record<LookupType, string> = {
  EMPLOYEE_TYPE: 'Employee types',
  EXAM_TYPE: 'Examination types',
  DOCUMENT_CATEGORY: 'Document categories',
  ADMISSION_CATEGORY: 'Admission categories',
  ROOM_CATEGORY: 'Room categories',
  FEE_CATEGORY: 'Fee categories',
  PAYMENT_METHOD: 'Payment methods',
  ATTENDANCE_TYPE: 'Attendance types',
};

export const SUBJECT_TYPES = ['CORE', 'ELECTIVE', 'PRACTICAL', 'EXTRA_CURRICULAR'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];
export const SUBJECT_TYPE_LABELS: Record<SubjectType, string> = {
  CORE: 'Core',
  ELECTIVE: 'Elective',
  PRACTICAL: 'Practical',
  EXTRA_CURRICULAR: 'Extra-curricular',
};

export const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_LABELS: Record<Weekday, string> = {
  MON: 'Monday',
  TUE: 'Tuesday',
  WED: 'Wednesday',
  THU: 'Thursday',
  FRI: 'Friday',
  SAT: 'Saturday',
  SUN: 'Sunday',
};

export const HOLIDAY_TYPES = ['PUBLIC', 'SCHOOL', 'RELIGIOUS', 'VACATION', 'OTHER'] as const;
export type HolidayType = (typeof HOLIDAY_TYPES)[number];
export const HOLIDAY_TYPE_LABELS: Record<HolidayType, string> = {
  PUBLIC: 'Public holiday',
  SCHOOL: 'School holiday',
  RELIGIOUS: 'Religious holiday',
  VACATION: 'Vacation',
  OTHER: 'Other',
};

export const PERIOD_KINDS = ['LESSON', 'BREAK', 'ASSEMBLY'] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];
export const PERIOD_KIND_LABELS: Record<PeriodKind, string> = {
  LESSON: 'Lesson',
  BREAK: 'Break',
  ASSEMBLY: 'Assembly',
};

export const AUDIT_ACTIONS = [
  'CREATE',
  'UPDATE',
  'DELETE',
  'ACTIVATE',
  'DEACTIVATE',
  'LOGIN',
  'LOGIN_FAILED',
  'LOGOUT',
  'PASSWORD_RESET',
  'PASSWORD_CHANGED',
  'MFA_ENABLED',
  'MFA_DISABLED',
  'TWO_STEP_POLICY_CHANGED',
  'INVITE',
  'SUSPEND',
  'REACTIVATE',
  'ROLE_ASSIGNED',
  'ROLE_REVOKED',
  'PERMISSIONS_CHANGED',
  'SESSION_REVOKED',
  'STATUS_CHANGED',
  'ADMIT',
  'PROMOTE',
  'TRANSFER',
  'WITHDRAW',
  'ATTENDANCE_MARKED',
  'IMPORT',
  'MARKS_SAVED',
  'SUBMIT',
  'APPROVE',
  'RETURN',
  'REOPEN',
  'PUBLISH',
  'UNPUBLISH',
  'GENERATE',
  'CANCEL',
  'PAYMENT_RECEIVED',
  'REVERSE',
  'REJECT',
  'REVOKE',
  'FINALIZE',
  'MARK_PAID',
  'REMIND',
  'EXPORT',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  CREATE: 'Created',
  UPDATE: 'Updated',
  DELETE: 'Deleted',
  ACTIVATE: 'Activated',
  DEACTIVATE: 'Deactivated',
  LOGIN: 'Signed in',
  LOGIN_FAILED: 'Failed sign-in',
  LOGOUT: 'Signed out',
  PASSWORD_RESET: 'Password reset',
  PASSWORD_CHANGED: 'Password changed',
  MFA_ENABLED: 'Two-step sign-in on',
  MFA_DISABLED: 'Two-step sign-in off',
  TWO_STEP_POLICY_CHANGED: 'Two-step sign-in rule changed',
  INVITE: 'Invited',
  SUSPEND: 'Suspended',
  REACTIVATE: 'Reactivated',
  ROLE_ASSIGNED: 'Role assigned',
  ROLE_REVOKED: 'Role revoked',
  PERMISSIONS_CHANGED: 'Permissions changed',
  SESSION_REVOKED: 'Session revoked',
  STATUS_CHANGED: 'Status changed',
  ADMIT: 'Admitted',
  PROMOTE: 'Promoted',
  TRANSFER: 'Transferred',
  WITHDRAW: 'Withdrawn',
  ATTENDANCE_MARKED: 'Attendance marked',
  IMPORT: 'Imported',
  MARKS_SAVED: 'Marks saved',
  SUBMIT: 'Submitted',
  APPROVE: 'Approved',
  RETURN: 'Returned',
  REOPEN: 'Reopened',
  PUBLISH: 'Published',
  UNPUBLISH: 'Publication withdrawn',
  GENERATE: 'Generated',
  CANCEL: 'Cancelled',
  PAYMENT_RECEIVED: 'Payment received',
  REVERSE: 'Reversed',
  REJECT: 'Rejected',
  REVOKE: 'Revoked',
  FINALIZE: 'Finalized',
  MARK_PAID: 'Marked as paid',
  REMIND: 'Sent reminders',
  EXPORT: 'Exported',
};

/** Human-readable names for audited entity types. */
export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  Organization: 'Organization',
  Campus: 'Campus',
  User: 'User',
  Role: 'Role',
  UserRole: 'Role assignment',
  Session: 'Session',
  AcademicYear: 'Academic year',
  AcademicSession: 'Academic term',
  SchoolClass: 'Class',
  Section: 'Section',
  Subject: 'Subject',
  Department: 'Department',
  Designation: 'Designation',
  Holiday: 'Holiday',
  Shift: 'Shift',
  PeriodDefinition: 'Period',
  Room: 'Room',
  GradingScale: 'Grading scale',
  Lookup: 'Lookup value',
  SchoolSettings: 'School settings',
  Student: 'Student',
  Guardian: 'Guardian',
  StudentMedical: 'Medical record',
  Enrollment: 'Enrollment',
  AdmissionEnquiry: 'Admission enquiry',
  AdmissionApplication: 'Admission application',
  StudentAttendance: 'Attendance',
  AttendanceCorrection: 'Attendance correction',
  Exam: 'Exam',
  ExamPaper: 'Exam paper',
  MarkSheet: 'Mark sheet',
  ExamPublication: 'Result publication',
  Assignment: 'Assignment',
  Quiz: 'Quiz',
  QuizQuestion: 'Quiz question',
  QuestionBankItem: 'Question bank item',
  QuizAttempt: 'Quiz attempt',
  FeeHead: 'Fee head',
  FeeStructure: 'Fee structure',
  StudentConcession: 'Concession',
  FeeVoucher: 'Fee voucher',
  FeePayment: 'Fee payment',
  LedgerAccount: 'Ledger account',
  JournalEntry: 'Journal entry',
  Employee: 'Employee',
  StaffAttendance: 'Staff attendance',
  LeaveType: 'Leave type',
  LeaveRequest: 'Leave request',
  PayComponent: 'Pay component',
  EmployeeSalary: 'Salary',
  PayrollRun: 'Payroll run',
  Timetable: 'Timetable',
  TimetableEntry: 'Timetable lesson',
  WorkflowDefinition: 'Workflow',
  ApprovalRequest: 'Approval request',
  ReportDefinition: 'Report',
  NotificationSetting: 'Notification setting',
  NotificationBroadcast: 'Announcement',
  ClassSubject: 'Class subject',
  TeachingAssignment: 'Teaching assignment',
  ImportJob: 'Import',
};

/** Defensive fallback: turns `SOME_VALUE` into `Some value` if a label is missing. */
export function humanizeEnum(value: string): string {
  const lower = value.replace(/_/g, ' ').toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function labelFor<T extends string>(labels: Record<T, string>, value: T): string {
  return labels[value] ?? humanizeEnum(value);
}
