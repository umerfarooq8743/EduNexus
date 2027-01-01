// Phase C — Co-scholastic grades (conduct, sports, art…): each area has a grade scale of its own.
// They are reported beside the academic result and never count towards a percentage, grade or rank.

export interface CoScholasticGradeOption {
  /** Short code shown on the report card, e.g. "A". */
  grade: string;
  /** What the grade means, e.g. "Outstanding". */
  descriptor: string;
}

export const CO_SCHOLASTIC_MIN_GRADES = 2;
export const CO_SCHOLASTIC_MAX_GRADES = 10;

/** A sensible starting scale (best first); every area can change it. */
export const DEFAULT_CO_SCHOLASTIC_GRADES: readonly CoScholasticGradeOption[] = [
  { grade: 'A', descriptor: 'Outstanding' },
  { grade: 'B', descriptor: 'Very good' },
  { grade: 'C', descriptor: 'Good' },
  { grade: 'D', descriptor: 'Satisfactory' },
  { grade: 'E', descriptor: 'Needs improvement' },
];

/** Why a grade scale can't be used, or null when it's fine. Grades are compared without regard to case. */
export function coScholasticScaleProblem(grades: readonly CoScholasticGradeOption[]): string | null {
  if (grades.length < CO_SCHOLASTIC_MIN_GRADES) return `Add at least ${CO_SCHOLASTIC_MIN_GRADES} grades.`;
  if (grades.length > CO_SCHOLASTIC_MAX_GRADES) return `Use at most ${CO_SCHOLASTIC_MAX_GRADES} grades.`;
  const seen = new Set<string>();
  for (const g of grades) {
    const code = g.grade.trim();
    if (!code) return 'Every grade needs a code.';
    if (code.length > 10) return 'Grade codes can have at most 10 characters.';
    if (!g.descriptor.trim()) return `Describe what grade ${code} means.`;
    const key = code.toUpperCase();
    if (seen.has(key)) return `Grade ${code} appears more than once.`;
    seen.add(key);
  }
  return null;
}

/** The grade codes no longer offered by a changed scale (so grades already given with them would be orphaned). */
export function removedGrades(before: readonly CoScholasticGradeOption[], after: readonly CoScholasticGradeOption[]): string[] {
  const kept = new Set(after.map((g) => g.grade.trim()));
  return before.map((g) => g.grade.trim()).filter((g) => !kept.has(g));
}

export interface CoScholasticAreaInfo {
  id: string;
  name: string;
  sortOrder: number;
  grades: readonly CoScholasticGradeOption[];
}

/** One line of the co-scholastic part of a report card. */
export interface CoScholasticEntry {
  area: string;
  grade: string;
  descriptor: string | null;
  remarks: string | null;
}

/** A student's grades as report-card lines, in the areas' order (then by name). Grades of unknown areas are left out. */
export function coScholasticEntries(
  areas: readonly CoScholasticAreaInfo[],
  grades: readonly { areaId: string; grade: string; remarks?: string | null }[],
): CoScholasticEntry[] {
  const byArea = new Map(areas.map((a) => [a.id, a]));
  return grades
    .filter((g) => byArea.has(g.areaId))
    .map((g) => ({ g, area: byArea.get(g.areaId)! }))
    .sort((x, y) => x.area.sortOrder - y.area.sortOrder || x.area.name.localeCompare(y.area.name))
    .map(({ g, area }) => ({
      area: area.name,
      grade: g.grade,
      descriptor: area.grades.find((o) => o.grade === g.grade)?.descriptor ?? null,
      remarks: g.remarks ?? null,
    }));
}

/** How many student × area grades are still missing (each student needs one grade in every area). */
export function missingCoScholasticGrades(
  studentIds: readonly string[],
  areaIds: readonly string[],
  grades: readonly { studentId: string; areaId: string }[],
): number {
  const given = new Set(grades.map((g) => `${g.studentId}:${g.areaId}`));
  let missing = 0;
  for (const s of studentIds) for (const a of areaIds) if (!given.has(`${s}:${a}`)) missing++;
  return missing;
}
