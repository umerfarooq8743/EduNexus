/**
 * Performance analytics: deterministic rules on top of simple statistics. Every risk level comes
 * with the factors that produced it, so staff can see *why* a student is flagged. No machine-learning
 * model or LLM decides a risk level.
 */

export const RISK_LEVELS = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = { HIGH: 'High risk', MEDIUM: 'Needs attention', LOW: 'On track' };

export const mean = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Population standard deviation. */
export function stdDev(xs: readonly number[]): number | null {
  const m = mean(xs);
  if (m === null) return null;
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length);
}

/** How many standard deviations `x` is from the mean; null when the spread is (almost) zero. */
export function zScore(x: number, m: number | null, sd: number | null): number | null {
  if (m === null || sd === null || sd < 0.5) return null;
  return (x - m) / sd;
}

/** Least-squares slope of y over 0, 1, 2, … (change per step); null for fewer than two points. */
export function slope(ys: readonly number[]): number | null {
  const n = ys.length;
  if (n < 2) return null;
  const xm = (n - 1) / 2;
  const ym = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  ys.forEach((y, x) => {
    num += (x - xm) * (y - ym);
    den += (x - xm) ** 2;
  });
  return num / den;
}

/** Share of marked days attended: present/late/excused count fully, half days half, leave and absence not at all. */
export function attendanceRate(counts: Partial<Record<'PRESENT' | 'ABSENT' | 'LATE' | 'HALF_DAY' | 'LEAVE' | 'EXCUSED', number>>): number | null {
  const c = (k: keyof typeof counts) => counts[k] ?? 0;
  const total = c('PRESENT') + c('ABSENT') + c('LATE') + c('HALF_DAY') + c('LEAVE') + c('EXCUSED');
  if (total === 0) return null;
  return (100 * (c('PRESENT') + c('LATE') + c('EXCUSED') + 0.5 * c('HALF_DAY'))) / total;
}

export interface RiskInput {
  /** Attendance over the analysis window (%), null without marked days. */
  attendance: number | null;
  /** Attendance in the last 30 days and the 30 days before (each needs a few marked days). */
  attendanceRecent: number | null;
  attendancePrevious: number | null;
  /** Latest published result. */
  latestPercent: number | null;
  latestPassed: boolean | null;
  failedSubjects: string[];
  /** Section mean and spread for that exam. */
  sectionMean: number | null;
  sectionStd: number | null;
  /** Percentages of published exams this year, oldest first. */
  history: number[];
  /** Days the oldest unpaid fee voucher is overdue; undefined when the viewer may not see fees. */
  feeOverdueDays?: number | null;
}

export interface RiskFactor {
  key: 'attendance' | 'attendance_drop' | 'failed' | 'below_section' | 'falling' | 'fees';
  label: string;
  detail: string;
  points: number;
}

export interface RiskResult {
  score: number;
  level: RiskLevel;
  factors: RiskFactor[];
  /** True when there's neither attendance nor a published result to judge by. */
  insufficientData: boolean;
}

const pct = (n: number) => `${Math.round(n)}%`;

export function assessRisk(i: RiskInput): RiskResult {
  const factors: RiskFactor[] = [];
  if (i.attendance !== null) {
    if (i.attendance < 75) factors.push({ key: 'attendance', label: 'Low attendance', detail: `${pct(i.attendance)} attendance, below 75%`, points: 35 });
    else if (i.attendance < 85) factors.push({ key: 'attendance', label: 'Attendance slipping', detail: `${pct(i.attendance)} attendance, below 85%`, points: 15 });
  }
  if (i.attendanceRecent !== null && i.attendancePrevious !== null && i.attendancePrevious - i.attendanceRecent >= 10) {
    factors.push({ key: 'attendance_drop', label: 'Attendance dropping', detail: `${pct(i.attendancePrevious)} → ${pct(i.attendanceRecent)} over the last 30 days`, points: 15 });
  }
  if (i.latestPassed === false) {
    const subjects = i.failedSubjects.length ? `: ${i.failedSubjects.slice(0, 3).join(', ')}${i.failedSubjects.length > 3 ? ', …' : ''}` : '';
    factors.push({ key: 'failed', label: 'Failed the latest exam', detail: `${i.latestPercent === null ? '' : `${pct(i.latestPercent)} overall`}${subjects}`.replace(/^: /, ''), points: 30 });
  }
  if (i.latestPercent !== null) {
    const z = zScore(i.latestPercent, i.sectionMean, i.sectionStd);
    if (z !== null && z <= -1.5) factors.push({ key: 'below_section', label: 'Far below the section', detail: `${pct(i.latestPercent)} against a section average of ${pct(i.sectionMean!)}`, points: 20 });
    else if (z !== null && z <= -1) factors.push({ key: 'below_section', label: 'Below the section', detail: `${pct(i.latestPercent)} against a section average of ${pct(i.sectionMean!)}`, points: 10 });
  }
  const s = slope(i.history);
  if (s !== null && s <= -5) {
    factors.push({ key: 'falling', label: 'Results falling', detail: `${i.history.map(pct).join(' → ')} across this year’s exams`, points: 15 });
  }
  if (i.feeOverdueDays != null && i.feeOverdueDays >= 30) {
    factors.push({ key: 'fees', label: 'Fees overdue', detail: `Oldest unpaid voucher ${i.feeOverdueDays} days overdue`, points: 10 });
  }
  const score = Math.min(100, factors.reduce((a, f) => a + f.points, 0));
  return {
    score,
    level: score >= 50 ? 'HIGH' : score >= 25 ? 'MEDIUM' : 'LOW',
    factors: factors.sort((a, b) => b.points - a.points),
    insufficientData: i.attendance === null && i.latestPercent === null,
  };
}
