/** Phase B domain enums (students, admissions, attendance) with display labels. */

export const ROLE_DATA_SCOPES = ['CAMPUS', 'ASSIGNED_SECTIONS', 'OWN_RECORDS'] as const;
export type RoleDataScope = (typeof ROLE_DATA_SCOPES)[number];
export const ROLE_DATA_SCOPE_LABELS: Record<RoleDataScope, string> = {
  CAMPUS: 'Whole campus',
  ASSIGNED_SECTIONS: 'Assigned sections only',
  OWN_RECORDS: 'Own records only',
};

export const GENDERS = ['MALE', 'FEMALE', 'OTHER'] as const;
export type Gender = (typeof GENDERS)[number];
export const GENDER_LABELS: Record<Gender, string> = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other' };

export const STUDENT_STATUSES = [
  'ACTIVE',
  'INACTIVE',
  'SUSPENDED',
  'TRANSFERRED_OUT',
  'WITHDRAWN',
  'GRADUATED',
] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];
export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  SUSPENDED: 'Suspended',
  TRANSFERRED_OUT: 'Transferred out',
  WITHDRAWN: 'Withdrawn',
  GRADUATED: 'Graduated',
};

export const GUARDIAN_RELATIONSHIPS = [
  'FATHER',
  'MOTHER',
  'GUARDIAN',
  'GRANDPARENT',
  'SIBLING',
  'UNCLE',
  'AUNT',
  'OTHER',
] as const;
export type GuardianRelationship = (typeof GUARDIAN_RELATIONSHIPS)[number];
export const GUARDIAN_RELATIONSHIP_LABELS: Record<GuardianRelationship, string> = {
  FATHER: 'Father',
  MOTHER: 'Mother',
  GUARDIAN: 'Legal guardian',
  GRANDPARENT: 'Grandparent',
  SIBLING: 'Sibling',
  UNCLE: 'Uncle',
  AUNT: 'Aunt',
  OTHER: 'Other',
};

export const ENROLLMENT_STATUSES = ['ACTIVE', 'PROMOTED', 'REPEATED', 'TRANSFERRED', 'WITHDRAWN', 'COMPLETED'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];
export const ENROLLMENT_STATUS_LABELS: Record<EnrollmentStatus, string> = {
  ACTIVE: 'Current',
  PROMOTED: 'Promoted',
  REPEATED: 'Repeated',
  TRANSFERRED: 'Transferred',
  WITHDRAWN: 'Withdrawn',
  COMPLETED: 'Completed',
};

export const ENQUIRY_STATUSES = ['NEW', 'CONTACTED', 'FOLLOW_UP', 'CONVERTED', 'CLOSED'] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const ENQUIRY_STATUS_LABELS: Record<EnquiryStatus, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  FOLLOW_UP: 'Follow-up due',
  CONVERTED: 'Converted',
  CLOSED: 'Closed',
};

export const APPLICATION_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'WAITLISTED',
  'REJECTED',
  'ADMITTED',
  'WITHDRAWN',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  APPROVED: 'Approved',
  WAITLISTED: 'Waiting list',
  REJECTED: 'Rejected',
  ADMITTED: 'Admitted',
  WITHDRAWN: 'Withdrawn',
};

/** Allowed application status transitions; the API rejects anything else. */
export const APPLICATION_TRANSITIONS: Record<ApplicationStatus, readonly ApplicationStatus[]> = {
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'WAITLISTED', 'REJECTED', 'WITHDRAWN'],
  UNDER_REVIEW: ['APPROVED', 'WAITLISTED', 'REJECTED', 'WITHDRAWN'],
  WAITLISTED: ['APPROVED', 'REJECTED', 'WITHDRAWN'],
  APPROVED: ['ADMITTED', 'WITHDRAWN'],
  REJECTED: [],
  ADMITTED: [],
  WITHDRAWN: [],
};

export function canTransitionApplication(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return APPLICATION_TRANSITIONS[from].includes(to);
}

export const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'LEAVE', 'EXCUSED'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  HALF_DAY: 'Half day',
  LEAVE: 'Leave',
  EXCUSED: 'Excused',
};
/** Short codes used in attendance registers. */
export const ATTENDANCE_STATUS_CODES: Record<AttendanceStatus, string> = {
  PRESENT: 'P',
  ABSENT: 'A',
  LATE: 'L',
  HALF_DAY: 'H',
  LEAVE: 'LV',
  EXCUSED: 'E',
};

export const CORRECTION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];
export const CORRECTION_STATUS_LABELS: Record<CorrectionStatus, string> = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

export type AttendanceCounts = Partial<Record<AttendanceStatus, number>>;

export interface AttendanceSummary {
  /** Records that count towards the percentage (everything except EXCUSED). */
  countable: number;
  /** Attended units: PRESENT and LATE count 1, HALF_DAY counts 0.5. */
  attended: number;
  /** Percentage rounded to 2 decimals, or null when nothing is countable. */
  percentage: number | null;
  total: number;
}

/**
 * Attendance percentage policy (documented, unit- and mutation-tested):
 * - PRESENT and LATE count as attended (1).
 * - HALF_DAY counts as half attended (0.5).
 * - ABSENT and LEAVE count as not attended (0).
 * - EXCUSED is excluded from both numerator and denominator.
 */
export function summarizeAttendance(counts: AttendanceCounts): AttendanceSummary {
  const n = (s: AttendanceStatus) => Math.max(0, counts[s] ?? 0);
  const total = ATTENDANCE_STATUSES.reduce((sum, s) => sum + n(s), 0);
  const countable = total - n('EXCUSED');
  const attended = n('PRESENT') + n('LATE') + n('HALF_DAY') * 0.5;
  const percentage = countable === 0 ? null : Math.round((attended / countable) * 10000) / 100;
  return { countable, attended, percentage, total };
}

/** Format a sequence number, e.g. ("CEN", 2026, 42) → "CEN-2026-0042". */
export function formatSequenceNumber(prefix: string, year: number, value: number, width = 4): string {
  if (!Number.isInteger(value) || value < 1) throw new Error('Sequence value must be a positive integer');
  const cleanPrefix = prefix.trim().toUpperCase();
  const body = `${year}-${String(value).padStart(width, '0')}`;
  return cleanPrefix ? `${cleanPrefix}-${body}` : body;
}
