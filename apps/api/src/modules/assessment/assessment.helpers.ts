import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { toDateOnly, todayIn } from '../../common/dates.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';

export const EXAM_SUMMARY_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  academicSessionId: true,
  gradingScaleId: true,
  name: true,
  type: true,
  startDate: true,
  endDate: true,
  status: true,
  instructions: true,
  createdAt: true,
  campus: { select: { id: true, name: true, code: true } },
  academicYear: { select: { id: true, name: true, startDate: true, endDate: true } },
  academicSession: { select: { id: true, name: true } },
  gradingScale: { select: { id: true, name: true, passingPercent: true } },
} as const satisfies Prisma.ExamSelect;

export type ExamSummary = Prisma.ExamGetPayload<{ select: typeof EXAM_SUMMARY_SELECT }>;

/**
 * Enrollments active during an exam (history-aware): in the exam's academic year and not ended before
 * the exam started. Promotions after the exam don't drop students from its results.
 */
export function rosterWindow(exam: { academicYearId: string; startDate: Date; endDate: Date }): Prisma.EnrollmentWhereInput {
  return {
    academicYearId: exam.academicYearId,
    startDate: { lte: exam.endDate },
    OR: [{ endDate: null }, { endDate: { gte: exam.startDate } }],
    student: { deletedAt: null },
  };
}

/** Students placed in the given section(s) during an exam. */
export function rosterWhere(sectionId: string | { in: string[] }, exam: { academicYearId: string; startDate: Date; endDate: Date }): Prisma.EnrollmentWhereInput {
  return { ...rosterWindow(exam), sectionId };
}

@Injectable()
export class AssessmentAccess {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: RecordScopeService,
  ) {}

  resolve(viewer: Viewer): Promise<RecordScope> {
    return this.records.resolve(viewer);
  }

  /** "Today" in the organization's time zone. */
  async today(organizationId: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
    return todayIn(org?.timezone);
  }

  async examInScope(organizationId: string, campusIds: readonly string[], id: string, tx: Tx = this.prisma): Promise<ExamSummary> {
    const exam = await tx.exam.findFirst({
      where: { id, organizationId, campusId: { in: [...campusIds] } },
      select: EXAM_SUMMARY_SELECT,
    });
    if (!exam) throw new NotFoundException('Exam not found.');
    return exam;
  }

  /**
   * Does the viewer teach this subject in this section in the exam's year?
   * Users with full campus access (exam controllers, principals) always can.
   */
  async teaches(rs: RecordScope, userId: string, section: { id: string; campusId: string }, subjectId: string, academicYearId: string): Promise<boolean> {
    if (rs.fullCampusIds.includes(section.campusId)) return true;
    const count = await this.prisma.teachingAssignment.count({
      where: { teacherId: userId, sectionId: section.id, subjectId, academicYearId },
    });
    return count > 0;
  }

  async assertTeaches(rs: RecordScope, userId: string, section: { id: string; campusId: string }, subjectId: string, academicYearId: string): Promise<void> {
    if (!(await this.teaches(rs, userId, section, subjectId, academicYearId))) {
      throw new ForbiddenException('You can only enter marks for subjects you teach in this section.');
    }
  }

  /**
   * Section × subject pairs the viewer may set work for (assignments, quizzes) in the current year:
   * every curriculum subject on campuses where they have full access, otherwise only
   * the subjects they teach (by teaching assignment).
   */
  async teachingOptions(viewer: Viewer, campusesWithPermission: readonly string[]) {
    const rs = await this.resolve(viewer);
    const year = await this.prisma.academicYear.findFirst({ where: { organizationId: rs.organizationId, isCurrent: true }, select: { id: true, name: true } });
    const campuses = campusesWithPermission.filter((c) => rs.campusIds.includes(c));
    if (!year || campuses.length === 0) return { academicYear: year, items: [] };
    const full = campuses.filter((c) => rs.fullCampusIds.includes(c));
    const taught = await this.prisma.teachingAssignment.findMany({
      where: { teacherId: viewer.userId, academicYearId: year.id, section: { campusId: { in: campuses }, isActive: true } },
      select: { sectionId: true, subjectId: true },
    });
    const sections = await this.prisma.section.findMany({
      where: { isActive: true, OR: [{ campusId: { in: full } }, { id: { in: taught.map((t) => t.sectionId) } }] },
      select: { id: true, name: true, campusId: true, classId: true, schoolClass: { select: { name: true, gradeLevel: true } } },
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { name: 'asc' }],
    });
    const curriculum = await this.prisma.classSubject.findMany({
      where: { classId: { in: [...new Set(sections.map((s) => s.classId))] } },
      select: { classId: true, subject: { select: { id: true, name: true, code: true } } },
      orderBy: { subject: { name: 'asc' } },
    });
    const taughtKeys = new Set(taught.map((t) => `${t.sectionId}:${t.subjectId}`));
    const items = sections
      .map((s) => ({
        sectionId: s.id,
        campusId: s.campusId,
        className: s.schoolClass.name,
        sectionName: s.name,
        subjects: curriculum
          .filter((c) => c.classId === s.classId && (full.includes(s.campusId) || taughtKeys.has(`${s.id}:${c.subject.id}`)))
          .map((c) => c.subject),
      }))
      .filter((s) => s.subjects.length > 0);
    return { academicYear: year, items };
  }

  /** Sections visible to the viewer, as a reusable filter. */
  sectionWhere(rs: RecordScope): Prisma.SectionWhereInput {
    return RecordScopeService.sectionWhere(rs);
  }

  dateOnly(value: string): Date {
    return toDateOnly(value);
  }
}
