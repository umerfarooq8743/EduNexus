import type { QuestionDifficulty, QuestionType, QuizAttemptStatus, QuizAvailability, QuizOption, QuizStatus } from '@school/shared';

type Person = { id: string; firstName: string; lastName: string };

export interface QuestionFields {
  type: QuestionType;
  text: string;
  options: QuizOption[];
  correctOptionIds: string[];
  acceptedAnswers: string[];
  marks: number;
  explanation: string | null;
}

export interface BankItem extends QuestionFields {
  id: string;
  campusId: string;
  subjectId: string;
  classId: string | null;
  difficulty: QuestionDifficulty;
  createdById: string;
  createdAt: string;
  campus: { id: string; name: string };
  subject: { id: string; name: string; code: string };
  schoolClass: { id: string; name: string } | null;
  createdBy: Person;
  canManage: boolean;
}

export interface QuizRow {
  id: string;
  campusId: string;
  sectionId: string;
  subjectId: string;
  title: string;
  instructions: string | null;
  status: QuizStatus;
  opensAt: string;
  closesAt: string;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  shuffleQuestions: boolean;
  showAnswers: boolean;
  publishedAt: string | null;
  closedAt: string | null;
  createdById: string;
  section: { id: string; name: string; classId: string; schoolClass: { id: string; name: string } };
  subject: { id: string; name: string; code: string };
  createdBy: Person;
  questions?: number;
  attempted?: number;
  students?: number;
}

export interface QuizQuestion extends QuestionFields {
  id: string;
  position: number;
  sourceItemId: string | null;
}

export interface QuizDetail extends Omit<QuizRow, 'questions'> {
  questions: QuizQuestion[];
  totalMarks: number;
  canManage: boolean;
}

export interface AttemptSummary {
  id: string;
  attemptNumber: number;
  status: QuizAttemptStatus;
  startedAt: string;
  deadlineAt: string;
  submittedAt: string | null;
  autoSubmitted: boolean;
  score: number | null;
  maxScore: number;
  pendingReview: number;
}

export interface QuizResults {
  quiz: { id: string; title: string; status: QuizStatus; closesAt: string; maxAttempts: number };
  summary: { students: number; attempted: number; averagePercentage: number | null; highestPercentage: number | null; pendingReview: number };
  rows: {
    student: { id: string; firstName: string; lastName: string; admissionNumber: string; rollNumber: number | null; inSection: boolean };
    attempts: (AttemptSummary & { studentId: string })[];
    attemptsUsed: number;
    inProgress: boolean;
    best: { attemptId: string; score: number; maxScore: number; percentage: number } | null;
    pendingReview: number;
  }[];
  questions: { questionId: string; position: number; type: QuestionType; text: string; marks: number; answered: number; correct: number; correctRate: number | null; averageMarks: number | null }[];
}

export interface MyQuiz {
  id: string;
  title: string;
  instructions: string | null;
  status: QuizStatus;
  opensAt: string;
  closesAt: string;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  subject: { id: string; name: string; code: string };
  availability: QuizAvailability;
  questions: number;
  totalMarks: number;
  attempts: AttemptSummary[];
  attemptsUsed: number;
  inProgressAttemptId: string | null;
  canStart: boolean;
  best: { score: number; maxScore: number; percentage: number } | null;
}

export interface MyQuizzes {
  student: { id: string; firstName: string; lastName: string; admissionNumber: string; className: string | null; sectionName: string | null } | null;
  serverNow?: string;
  items: MyQuiz[];
}

export interface AttemptQuestion {
  id: string;
  number: number;
  type: QuestionType;
  text: string;
  options: QuizOption[];
  marks: number;
  response: { selectedOptionIds: string[]; textAnswer: string | null } | null;
  isCorrect?: boolean | null;
  marksAwarded?: number | null;
  gradedBy?: { firstName: string; lastName: string } | null;
  correctOptionIds?: string[];
  acceptedAnswers?: string[];
  explanation?: string | null;
}

export interface AttemptDetail extends AttemptSummary {
  percentage: number | null;
  serverNow: string;
  view: 'student' | 'staff';
  revealed: boolean;
  canGrade: boolean;
  quiz: {
    id: string;
    title: string;
    instructions: string | null;
    status: QuizStatus;
    closesAt: string;
    timeLimitMinutes: number | null;
    showAnswers: boolean;
    availability: QuizAvailability;
    subjectName: string;
    className: string;
    sectionName: string;
  };
  student: { id: string; firstName: string; lastName: string; admissionNumber: string };
  questions: AttemptQuestion[];
}
