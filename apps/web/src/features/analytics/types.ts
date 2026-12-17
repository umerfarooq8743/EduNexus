import type { RiskLevel } from '@school/shared';

export interface RiskFactorView {
  key: 'attendance' | 'attendance_drop' | 'failed' | 'below_section' | 'falling' | 'fees';
  label: string;
  detail: string;
  points: number;
}

export interface AtRiskRow {
  id: string;
  student: { id: string; name: string; admissionNumber: string };
  section: { id: string; name: string; gradeLevel: number };
  campusId: string;
  attendance: number | null;
  latest: { exam: string; percentage: number; passed: boolean } | null;
  score: number;
  level: RiskLevel;
  factors: RiskFactorView[];
  insufficientData: boolean;
}

export interface SectionComparison {
  section: { id: string; name: string; gradeLevel: number };
  students: number;
  averageScore: number | null;
  passRate: number | null;
  attendance: number | null;
  highRisk: number;
  needsAttention: number;
}

export interface SubjectDifficulty {
  code: string;
  name: string;
  students: number;
  averageScore: number;
  passRate: number;
}

export interface AnalyticsOverview {
  year: { id: string; name: string } | null;
  students: number;
  levels: Record<RiskLevel, number>;
  topFactors: { label: string; count: number }[];
  sections: SectionComparison[];
  subjects: SubjectDifficulty[];
  aiSummaryAvailable: boolean;
}

export interface AiSummary {
  text: string;
  model: string;
  generatedAt: string;
}
