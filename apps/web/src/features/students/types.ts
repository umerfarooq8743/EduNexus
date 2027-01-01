import type {
  ApplicationStatus,
  AttendanceCounts,
  AttendanceStatus,
  CorrectionStatus,
  EnquiryStatus,
  EnrollmentStatus,
  Gender,
  GuardianRelationship,
  StudentStatus,
} from '@school/shared';
import type { WorkflowLink } from '@/features/workflows/types';

export interface Address {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
}

export interface AcademicOptions {
  academicYears: { id: string; name: string; code: string; startDate: string; endDate: string; isCurrent: boolean }[];
  classes: { id: string; name: string; code: string; gradeLevel: number; campusId: string }[];
  sections: {
    id: string;
    name: string;
    code: string;
    capacity: number;
    classId: string;
    campusId: string;
    className: string;
    gradeLevel: number;
    campusName: string;
    campusCode: string;
    enrolled: number;
  }[];
}

export interface StudentRow {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  dateOfBirth: string;
  status: StudentStatus;
  photoUrl: string | null;
  admissionDate: string;
  campusId: string;
  campus: { id: string; name: string; code: string };
  currentEnrollment: {
    id: string;
    rollNumber: number | null;
    academicYear: { id: string; name: string };
    schoolClass: { id: string; name: string; gradeLevel: number };
    section: { id: string; name: string };
  } | null;
  primaryGuardian: {
    relationship: GuardianRelationship;
    guardian: { id: string; firstName: string; lastName: string; phone: string };
  } | null;
}

export interface GuardianLink {
  relationship: GuardianRelationship;
  isPrimary: boolean;
  isEmergencyContact: boolean;
  canPickUp: boolean;
  receivesCommunication: boolean;
  guardian: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string;
    alternatePhone: string | null;
    email: string | null;
    occupation: string | null;
    nationalId: string | null;
    address: Address;
  };
}

export interface EnrollmentRow {
  id: string;
  status: EnrollmentStatus;
  rollNumber: number | null;
  startDate: string;
  endDate: string | null;
  endReason: string | null;
  campus: { id: string; name: string; code: string };
  academicYear: { id: string; name: string };
  schoolClass: { id: string; name: string; gradeLevel: number };
  section: { id: string; name: string };
}

export interface StudentMedical {
  bloodGroup: string | null;
  allergies: string | null;
  conditions: string | null;
  medications: string | null;
  doctorName: string | null;
  doctorPhone: string | null;
  notes: string | null;
  updatedAt: string;
}

export interface AttendanceSummaryData {
  counts: AttendanceCounts;
  countable: number;
  attended: number;
  percentage: number | null;
  total: number;
}

export interface StudentProfile {
  id: string;
  campusId: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  dateOfBirth: string;
  nationalId: string | null;
  nationality: string | null;
  religion: string | null;
  email: string | null;
  phone: string | null;
  photoUrl: string | null;
  address: Address;
  status: StudentStatus;
  admissionDate: string;
  previousSchool: { name: string | null; lastClass: string | null; yearCompleted: number | null; reasonForLeaving: string | null } | null;
  createdAt: string;
  campus: { id: string; name: string; code: string };
  admissionCategory: { id: string; label: string } | null;
  guardians: GuardianLink[];
  enrollments: EnrollmentRow[];
  currentEnrollment: EnrollmentRow | null;
  application: { id: string; applicationNumber: string; status: ApplicationStatus; createdAt: string } | null;
  attendance: (AttendanceSummaryData & { academicYear: { id: string; name: string } }) | null;
  medical?: StudentMedical | null;
  canViewMedical: boolean;
  account: { id: string; email: string; firstName: string; lastName: string; status: string } | null;
  canManageAccount: boolean;
}

export interface TimelineEntry {
  id: string;
  action: string;
  entityType: string;
  summary: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface EnquiryRow {
  id: string;
  campusId: string;
  classId: string | null;
  studentName: string;
  guardianName: string;
  phone: string;
  email: string | null;
  source: string | null;
  status: EnquiryStatus;
  followUpDate: string | null;
  notes: string | null;
  createdAt: string;
  campus: { id: string; name: string; code: string };
  schoolClass: { id: string; name: string } | null;
  assignedTo: { id: string; firstName: string; lastName: string } | null;
  _count: { applications: number };
}

export interface ApplicationRow {
  id: string;
  applicationNumber: string;
  status: ApplicationStatus;
  campusId: string;
  academicYearId: string;
  classId: string;
  enquiryId: string | null;
  firstName: string;
  lastName: string;
  gender: Gender;
  dateOfBirth: string;
  previousSchool: StudentProfile['previousSchool'];
  address: Address;
  guardian: { firstName: string; lastName: string; phone: string; email?: string | null; relationship: GuardianRelationship; occupation?: string | null };
  notes: string | null;
  decisionReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  campus: { id: string; name: string; code: string };
  academicYear: { id: string; name: string };
  schoolClass: { id: string; name: string; gradeLevel: number };
  admissionCategory: { id: string; label: string } | null;
  reviewedBy: { id: string; firstName: string; lastName: string } | null;
  student: { id: string; admissionNumber: string } | null;
}

export interface RegisterStudent {
  enrollmentId: string;
  rollNumber: number | null;
  id: string;
  firstName: string;
  lastName: string;
  admissionNumber: string;
  photoUrl: string | null;
  gender: Gender;
  attendance: {
    id: string;
    status: AttendanceStatus;
    remarks: string | null;
    markedAt: string;
    markedBy: { firstName: string; lastName: string };
    corrections: { id: string; requestedStatus: AttendanceStatus }[];
  } | null;
}

export interface AttendanceRegister {
  date: string;
  today: string;
  section: {
    id: string;
    campusId: string;
    name: string;
    capacity: number;
    schoolClass: { id: string; name: string; gradeLevel: number };
    campus: { id: string; name: string };
    shift: { name: string; workingDays: string[] } | null;
  };
  holiday: { id: string; name: string; type: string } | null;
  isWorkingDay: boolean;
  isFuture: boolean;
  isMarked: boolean;
  canEdit: boolean;
  summary: AttendanceSummaryData & { enrolled: number; marked: number };
  students: RegisterStudent[];
}

export interface AttendanceOverview {
  date: string;
  sections: {
    sectionId: string;
    sectionName: string;
    className: string;
    campusName: string;
    enrolled: number;
    marked: number;
    counts: AttendanceCounts;
    percentage: number | null;
  }[];
  totals: AttendanceSummaryData;
  markedSections: number;
  pendingSections: number;
}

export interface DefaulterRow extends AttendanceSummaryData {
  studentId: string;
  student: { id: string; firstName: string; lastName: string; admissionNumber: string; status: StudentStatus; campusName: string };
  className: string | null;
  sectionName: string | null;
  guardian: { firstName: string; lastName: string; phone: string } | null;
}

export interface CorrectionRow {
  id: string;
  status: CorrectionStatus;
  currentStatus: AttendanceStatus;
  requestedStatus: AttendanceStatus;
  reason: string;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  requestedById: string;
  requestedBy: { firstName: string; lastName: string };
  reviewedBy: { firstName: string; lastName: string } | null;
  attendance: {
    date: string;
    student: { id: string; firstName: string; lastName: string; admissionNumber: string };
    section: { name: string; schoolClass: { name: string } };
    /** Set when the record is a period mark rather than the daily one. */
    period: { name: string } | null;
  };
  /** The approval workflow deciding this correction, when one is attached to corrections. */
  workflow?: WorkflowLink | null;
}

// ── Period-wise attendance ────────────────────────────────────────────────────
export interface PeriodLesson {
  subject: { name: string; code: string };
  teacher: { firstName: string; lastName: string } | null;
}

export interface PeriodInfo {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  sortOrder: number;
}

export interface PeriodPlan {
  date: string;
  today: string;
  section: AttendanceRegister['section'];
  holiday: AttendanceRegister['holiday'];
  isWorkingDay: boolean;
  isFuture: boolean;
  timetable: { number: string } | null;
  enrolled: number;
  periods: (PeriodInfo & { lesson: PeriodLesson | null; marked: number; canMark: boolean; blockedReason: string | null })[];
}

export interface PeriodRegister extends Omit<AttendanceRegister, 'students'> {
  period: PeriodInfo;
  lesson: PeriodLesson | null;
  canMark: boolean;
  blockedReason: string | null;
  students: (RegisterStudent & { daily: AttendanceStatus | null })[];
}

export interface PeriodReport {
  date: string;
  section: AttendanceRegister['section'];
  holiday: AttendanceRegister['holiday'];
  timetable: { number: string } | null;
  periods: (PeriodInfo & { lesson: PeriodLesson | null; marked: number })[];
  students: {
    id: string;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    rollNumber: number | null;
    daily: AttendanceStatus | null;
    statuses: Record<string, AttendanceStatus>;
    missed: string[];
    late: string[];
    unmarked: string[];
    missedWhilePresent: boolean;
    summary: AttendanceSummaryData;
  }[];
  summary: { enrolled: number; periodsMarked: number; studentsWhoMissed: number; missedWhilePresent: number };
}

export interface MyLessons {
  date: string;
  lessons: {
    sectionId: string;
    periodId: string;
    className: string;
    sectionName: string;
    subject: { name: string; code: string };
    period: { name: string; startTime: string; endTime: string };
    marked: number;
  }[];
}

export interface StudentAttendanceReport {
  student: { id: string; firstName: string; lastName: string; admissionNumber: string };
  from: string;
  to: string;
  summary: AttendanceSummaryData;
  monthly: (AttendanceSummaryData & { month: string })[];
  records: { id: string; date: string; status: AttendanceStatus; remarks: string | null; pendingCorrection: boolean; section: { name: string; schoolClass: { name: string } } }[];
}
