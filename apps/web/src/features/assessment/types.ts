import type { AssignmentStatus, AttendanceCounts, CoScholasticGradeOption, ExamStatus, ExamType, MarkSheetStatus, SubjectResult, SubmissionStatus, TermResultStatus, TermStudentResult } from '@school/shared';
import type { WorkflowLink } from '@/features/workflows/types';

type Person = { id: string; firstName: string; lastName: string };

export interface ExamRow {
  id: string;
  campusId: string;
  academicYearId: string;
  academicSessionId: string | null;
  gradingScaleId: string;
  name: string;
  type: ExamType;
  startDate: string;
  endDate: string;
  status: ExamStatus;
  instructions: string | null;
  createdAt: string;
  campus: { id: string; name: string; code: string };
  academicYear: { id: string; name: string; startDate: string; endDate: string };
  academicSession: { id: string; name: string } | null;
  gradingScale: { id: string; name: string; passingPercent: number };
  _count?: { papers: number };
}

export interface PaperRow {
  id: string;
  examId: string;
  classId: string;
  subjectId: string;
  paperDate: string | null;
  startTime: string | null;
  durationMinutes: number | null;
  maxMarks: number;
  passMarks: number;
  schoolClass: { id: string; name: string; gradeLevel: number };
  subject: { id: string; name: string; code: string };
  _count: { marks: number };
}

export interface ExamDetail extends ExamRow {
  papers: PaperRow[];
}

export interface SheetItem {
  paperId: string;
  sectionId: string;
  className: string;
  sectionName: string;
  subject: { id: string; name: string; code: string };
  paperDate: string | null;
  maxMarks: number;
  status: MarkSheetStatus | null;
  enrolled: number;
  marked: number;
  submittedBy: Person | null;
  reviewedBy: Person | null;
  reviewNote: string | null;
  canReview: boolean;
  /** The approval workflow deciding this sheet's latest submission, when one is attached to mark sheets. */
  workflow?: WorkflowLink | null;
}

export interface SheetsResponse {
  exam: { id: string; name: string; status: ExamStatus; campusId: string };
  items: SheetItem[];
}

export interface MarkSheetDetail {
  exam: { id: string; name: string; status: ExamStatus };
  paper: {
    id: string;
    examId: string;
    campusId: string;
    paperDate: string | null;
    maxMarks: number;
    passMarks: number;
    schoolClass: { id: string; name: string };
    subject: { id: string; name: string; code: string };
  };
  section: { id: string; name: string };
  sheet: {
    id: string | null;
    status: MarkSheetStatus | null;
    submittedAt: string | null;
    reviewedAt: string | null;
    reviewNote: string | null;
    submittedBy: Person | null;
    reviewedBy: Person | null;
  };
  lockedReason: string | null;
  canEdit: boolean;
  canSubmit: boolean;
  canReview: boolean;
  canReopen: boolean;
  workflow?: WorkflowLink | null;
  students: {
    id: string;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    rollNumber: number | null;
    mark: { marksObtained: number | null; isAbsent: boolean; remarks: string | null } | null;
  }[];
}

export interface Publication {
  id: string;
  publishedAt: string;
  withdrawnAt: string | null;
  withdrawReason: string | null;
  publishedBy: Person;
  withdrawnBy: Person | null;
  _count: { results: number };
}

export interface Readiness {
  examStatus: ExamStatus;
  papers: number;
  sheets: { total: number; notStarted: number; draft: number; submitted: number; approved: number };
  ready: boolean;
  publications: Publication[];
}

export interface ResultItem {
  student: { id: string; firstName: string; lastName: string; admissionNumber: string };
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  totalObtained: number;
  totalMax: number;
  percentage: number;
  grade: string | null;
  gradePoint: number | null;
  isPass: boolean;
  sectionRank: number | null;
  classRank: number | null;
  subjects: SubjectResult[];
  incomplete: boolean;
}

export interface ResultsSummary {
  count: number;
  passed: number;
  failed: number;
  passRate: number | null;
  averagePercentage: number | null;
  highestPercentage: number | null;
  gradeDistribution: Record<string, number>;
  subjects: { subjectCode: string; subjectName: string; averagePercentage: number; passRate: number }[];
}

export interface ResultsResponse {
  published: boolean;
  publication: Publication | null;
  summary: ResultsSummary;
  items: ResultItem[];
}

export interface StudentResultRow {
  percentage: number;
  totalObtained: number;
  totalMax: number;
  grade: string | null;
  isPass: boolean;
  sectionRank: number | null;
  classRank: number | null;
  exam: { id: string; name: string; type: ExamType; startDate: string; endDate: string; academicYear: { name: string } };
  schoolClass: { name: string };
  section: { name: string };
}

export interface ReportCardData {
  organization: { name: string; logoUrl: string | null };
  campus: { name: string; address: { line1?: string | null; city?: string | null } | null; phone: string | null; email: string | null };
  exam: { id: string; name: string; type: ExamType; startDate: string; endDate: string; academicYear: string; session: string | null };
  student: {
    id: string;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    dateOfBirth: string;
    gender: string;
    rollNumber: number | null;
    className: string;
    sectionName: string;
  };
  guardian: { relationship: string; guardian: { firstName: string; lastName: string } } | null;
  result: {
    totalObtained: number;
    totalMax: number;
    percentage: number;
    grade: string | null;
    gradePoint: number | null;
    remark: string | null;
    isPass: boolean;
    sectionRank: number | null;
    classRank: number | null;
    sectionSize: number;
    classSize: number;
    subjects: SubjectResult[];
    publishedAt: string;
  };
  attendance: { percentage: number | null; total: number; attended: number; countable: number; counts: AttendanceCounts; from: string; to: string };
  gradingScale: { name: string; passingPercent: number; bands: { grade: string; minPercent: number; maxPercent: number; gradePoint: number | null; remark?: string | null }[] };
}

export interface TermResultRecord {
  id: string;
  campusId: string;
  academicYearId: string;
  academicSessionId: string | null;
  gradingScaleId: string;
  name: string;
  status: TermResultStatus;
  createdAt: string;
  campus: { id: string; name: string };
  academicYear: { id: string; name: string };
  academicSession: { id: string; name: string } | null;
  gradingScale: { id: string; name: string; passingPercent: number };
  exams: { weight: number; exam: { id: string; name: string; type: ExamType; status: ExamStatus; startDate: string; endDate: string } }[];
}

export interface TermResultDetail extends TermResultRecord {
  publications: (Omit<Publication, '_count'> & { _count: { rows: number } })[];
}

interface TermPlacement {
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  sectionRank: number | null;
  classRank: number | null;
}

export interface TermResultsResponse {
  published: boolean;
  /** Exams whose results still have to be published. */
  waitingFor: string[];
  summary: ResultsSummary;
  items: (TermStudentResult & TermPlacement & { student: { id: string; firstName: string; lastName: string; admissionNumber: string } })[];
}

export type StudentTermResult = TermStudentResult & TermPlacement & { termResult: { id: string; name: string; academicYear: { name: string } }; publishedAt: string };

export type TermReportCardData = Omit<ReportCardData, 'exam' | 'result'> & {
  term: { id: string; name: string; academicYear: string; session: string | null };
  result: TermStudentResult & Pick<ReportCardData['result'], 'remark' | 'sectionRank' | 'classRank' | 'sectionSize' | 'classSize' | 'publishedAt'>;
  /** Approved co-scholastic grades, reported apart from the academic result. */
  coScholastic: CoScholasticEntry[];
};

export interface CoScholasticEntry {
  area: string;
  grade: string;
  descriptor: string | null;
  remarks: string | null;
}

export type { CoScholasticGradeOption };

export interface CoScholasticArea {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  grades: CoScholasticGradeOption[];
  inUse?: boolean;
}

export interface CoScholasticSheetList {
  term: { id: string; name: string; status: string; campusId: string };
  areas: { id: string; name: string }[];
  items: {
    sectionId: string;
    className: string;
    sectionName: string;
    status: MarkSheetStatus | null;
    students: number;
    graded: number;
    expected: number;
    submittedBy: { firstName: string; lastName: string } | null;
    reviewedBy: { firstName: string; lastName: string } | null;
    reviewNote: string | null;
    canReview: boolean;
  }[];
}

export interface CoScholasticSheet {
  term: { id: string; name: string; status: string };
  section: { id: string; name: string; className: string };
  areas: CoScholasticArea[];
  sheet: {
    id: string | null;
    status: MarkSheetStatus | null;
    submittedAt: string | null;
    reviewedAt: string | null;
    reviewNote: string | null;
    submittedBy: { firstName: string; lastName: string } | null;
    reviewedBy: { firstName: string; lastName: string } | null;
  };
  lockedReason: string | null;
  canEdit: boolean;
  canSubmit: boolean;
  canReview: boolean;
  canReopen: boolean;
  students: {
    id: string;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    rollNumber: number | null;
    grades: Record<string, { grade: string; remarks: string | null }>;
  }[];
}

export interface AssignmentRow {
  id: string;
  campusId: string;
  sectionId: string;
  subjectId: string;
  title: string;
  instructions: string | null;
  assignedDate: string;
  dueDate: string;
  maxMarks: number | null;
  status: AssignmentStatus;
  createdById: string;
  createdAt: string;
  section: { id: string; name: string; schoolClass: { id: string; name: string } };
  subject: { id: string; name: string; code: string };
  createdBy: Person;
  handedIn?: number;
  students?: number;
}

export interface AssignmentDetail extends Omit<AssignmentRow, 'students'> {
  canManage: boolean;
  students: {
    id: string;
    firstName: string;
    lastName: string;
    admissionNumber: string;
    rollNumber: number | null;
    submission: {
      status: SubmissionStatus;
      submittedOn: string | null;
      marks: number | null;
      feedback: string | null;
      gradedAt: string | null;
      gradedBy: { firstName: string; lastName: string } | null;
    };
  }[];
}

export interface AssignmentOptions {
  academicYear: { id: string; name: string } | null;
  items: { sectionId: string; campusId: string; className: string; sectionName: string; subjects: { id: string; name: string; code: string }[] }[];
}
