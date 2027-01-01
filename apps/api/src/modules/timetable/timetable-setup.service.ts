import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { WEEKDAYS, WEEKDAY_LABELS, type TeacherPeriodPreference, type Weekday } from '@school/shared';
import type { DoublePeriodsInput, DoublePeriodsQuery, TeacherAvailabilityInput, TeacherAvailabilityQuery } from '@school/validation';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { fullCampusIds } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';

const personName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
const dayOrder = (d: Weekday) => WEEKDAYS.indexOf(d);
const RULE_SELECT = {
  maxPeriodsPerDay: true,
  maxPeriodsPerWeek: true,
  note: true,
  updatedAt: true,
  slots: { select: { periodId: true, weekday: true, preference: true } },
} as const;

/**
 * Timetable setup: each teacher's availability at a campus (unavailable, avoided and preferred periods, part-time
 * limits) and the double periods of each class subject. The solver reads both when it builds a timetable.
 * Changing them needs `timetable:configure` with full access to the campus.
 */
@Injectable()
export class TimetableSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertCampus(scope: DataScope, campusId: string) {
    if (!fullCampusIds(scope).includes(campusId)) throw new NotFoundException('Campus not found.');
  }

  /** The campus's teachers this year (with their weekly lessons), their rules, and the bell schedule to mark. */
  async availability(scope: DataScope, q: TeacherAvailabilityQuery) {
    this.assertCampus(scope, q.campusId);
    const year = await this.prisma.academicYear.findFirst({ where: { id: q.academicYearId, organizationId: scope.organizationId }, select: { id: true } });
    if (!year) throw new NotFoundException('Academic year not found.');
    const [shifts, assignments, classSubjects, rules] = await Promise.all([
      this.prisma.shift.findMany({
        where: { campusId: q.campusId, isActive: true },
        select: { id: true, name: true, workingDays: true, periods: { where: { isActive: true }, select: { id: true, name: true, kind: true, startTime: true, endTime: true }, orderBy: { sortOrder: 'asc' } } },
        orderBy: { startTime: 'asc' },
      }),
      this.prisma.teachingAssignment.findMany({
        where: { campusId: q.campusId, academicYearId: q.academicYearId, subjectId: { not: null }, section: { isActive: true } },
        select: { sectionId: true, subjectId: true, teacherId: true, section: { select: { classId: true } }, teacher: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.classSubject.findMany({ where: { campusId: q.campusId, subject: { isActive: true } }, select: { classId: true, subjectId: true, periodsPerWeek: true } }),
      this.prisma.teacherAvailability.findMany({
        where: { campusId: q.campusId },
        select: { teacherId: true, teacher: { select: { firstName: true, lastName: true } }, ...RULE_SELECT },
      }),
    ]);

    // Weekly lessons per teacher, as the solver counts them (the first teacher of a section's subject teaches it).
    const periodsOf = new Map(classSubjects.map((cs) => [`${cs.classId}:${cs.subjectId}`, cs.periodsPerWeek]));
    const seen = new Set<string>();
    const teachers = new Map<string, { id: string; name: string; lessons: number }>();
    for (const a of assignments) {
      const key = `${a.sectionId}:${a.subjectId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const t = teachers.get(a.teacherId) ?? { id: a.teacherId, name: personName(a.teacher), lessons: 0 };
      t.lessons += periodsOf.get(`${a.section.classId}:${a.subjectId}`) ?? 0;
      teachers.set(a.teacherId, t);
    }
    for (const r of rules) if (!teachers.has(r.teacherId)) teachers.set(r.teacherId, { id: r.teacherId, name: personName(r.teacher), lessons: 0 });
    const ruleOf = new Map(rules.map((r) => [r.teacherId, r]));

    return {
      shifts: shifts.map((s) => ({ ...s, workingDays: [...s.workingDays].sort((a, b) => dayOrder(a) - dayOrder(b)) })),
      teachers: [...teachers.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((t) => {
          const r = ruleOf.get(t.id);
          return {
            teacher: { id: t.id, name: t.name },
            lessons: t.lessons,
            rule: r ? { maxPeriodsPerDay: r.maxPeriodsPerDay, maxPeriodsPerWeek: r.maxPeriodsPerWeek, note: r.note, updatedAt: r.updatedAt, slots: r.slots } : null,
          };
        }),
    };
  }

  /** Replaces a teacher's rules at the campus; with no marks, limits or note the rules are removed. */
  async saveAvailability(scope: DataScope, user: AuthenticatedUser, teacherId: string, input: TeacherAvailabilityInput) {
    this.assertCampus(scope, input.campusId);
    const teacher = await this.prisma.user.findFirst({ where: { id: teacherId, organizationId: scope.organizationId, deletedAt: null }, select: { id: true, firstName: true, lastName: true } });
    if (!teacher) throw new NotFoundException('Teacher not found.');
    const name = personName(teacher);

    // Every marked period must be a lesson period of a shift of this campus, on one of its working days.
    const periodIds = [...new Set(input.slots.map((s) => s.periodId))];
    const periods = periodIds.length
      ? await this.prisma.periodDefinition.findMany({
          where: { id: { in: periodIds }, campusId: input.campusId, isActive: true, kind: 'LESSON', shift: { isActive: true } },
          select: { id: true, name: true, shift: { select: { workingDays: true } } },
        })
      : [];
    const periodById = new Map(periods.map((p) => [p.id, p]));
    for (const s of input.slots) {
      const p = periodById.get(s.periodId);
      if (!p) throw new BadRequestException('A marked period isn’t a lesson period of this campus.');
      if (!p.shift.workingDays.includes(s.weekday)) throw new BadRequestException(`${WEEKDAY_LABELS[s.weekday]} isn’t a working day for ${p.name}.`);
    }

    const counts = (pref: TeacherPeriodPreference) => input.slots.filter((s) => s.preference === pref).length;
    const empty = input.slots.length === 0 && input.maxPeriodsPerDay === null && input.maxPeriodsPerWeek === null && !input.note;
    const where = { campusId_teacherId: { campusId: input.campusId, teacherId } };
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.teacherAvailability.findUnique({ where, select: { id: true } });
      if (empty) {
        if (before) {
          await tx.teacherAvailability.delete({ where });
          await this.audit.record(
            { action: 'DELETE', module: 'timetable', entityType: 'TeacherAvailability', entityId: before.id, campusId: input.campusId, summary: `Cleared the timetable availability of ${name}` },
            tx,
          );
        }
        return { teacher: { id: teacher.id, name }, rule: null };
      }
      const data = { maxPeriodsPerDay: input.maxPeriodsPerDay, maxPeriodsPerWeek: input.maxPeriodsPerWeek, note: input.note, updatedById: user.id };
      const saved = await tx.teacherAvailability.upsert({
        where,
        create: { organizationId: scope.organizationId, campusId: input.campusId, teacherId, ...data },
        update: data,
        select: { id: true },
      });
      await tx.teacherAvailabilitySlot.deleteMany({ where: { availabilityId: saved.id } });
      if (input.slots.length) await tx.teacherAvailabilitySlot.createMany({ data: input.slots.map((s) => ({ availabilityId: saved.id, ...s })) });
      const limits = [input.maxPeriodsPerDay ? `at most ${input.maxPeriodsPerDay} a day` : '', input.maxPeriodsPerWeek ? `at most ${input.maxPeriodsPerWeek} a week` : ''].filter(Boolean).join(', ');
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'timetable',
          entityType: 'TeacherAvailability',
          entityId: saved.id,
          campusId: input.campusId,
          summary: `Set the timetable availability of ${name}: ${counts('UNAVAILABLE')} unavailable, ${counts('AVOID')} avoided and ${counts('PREFERRED')} preferred periods${limits ? `; ${limits}` : ''}`,
        },
        tx,
      );
      const rule = await tx.teacherAvailability.findUniqueOrThrow({ where: { id: saved.id }, select: RULE_SELECT });
      return { teacher: { id: teacher.id, name }, rule };
    });
  }

  /** Class subjects of the campus with their weekly periods and how many of them are doubles. */
  async doublePeriods(scope: DataScope, q: DoublePeriodsQuery) {
    this.assertCampus(scope, q.campusId);
    const rows = await this.prisma.classSubject.findMany({
      where: { campusId: q.campusId, periodsPerWeek: { gt: 0 }, subject: { isActive: true }, schoolClass: { isActive: true } },
      select: {
        id: true,
        periodsPerWeek: true,
        doublePeriods: true,
        schoolClass: { select: { id: true, name: true, gradeLevel: true } },
        subject: { select: { id: true, name: true, code: true, requiresLab: true } },
      },
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { schoolClass: { name: 'asc' } }, { subject: { name: 'asc' } }],
    });
    return { items: rows };
  }

  async setDoublePeriods(scope: DataScope, id: string, input: DoublePeriodsInput) {
    const row = await this.prisma.classSubject.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: fullCampusIds(scope) } },
      select: { id: true, campusId: true, periodsPerWeek: true, doublePeriods: true, schoolClass: { select: { name: true } }, subject: { select: { name: true } } },
    });
    if (!row) throw new NotFoundException('Class subject not found.');
    const label = `${row.schoolClass.name} ${row.subject.name}`;
    if (2 * input.doublePeriods > row.periodsPerWeek) {
      throw new BadRequestException(`${label} has ${row.periodsPerWeek} periods a week, so at most ${Math.floor(row.periodsPerWeek / 2)} can be double periods.`);
    }
    if (input.doublePeriods === row.doublePeriods) return { id: row.id, doublePeriods: row.doublePeriods };
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.classSubject.update({ where: { id }, data: { doublePeriods: input.doublePeriods }, select: { id: true, doublePeriods: true } });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'timetable',
          entityType: 'ClassSubject',
          entityId: id,
          campusId: row.campusId,
          summary: `Set ${label} to ${input.doublePeriods} double period${input.doublePeriods === 1 ? '' : 's'} a week`,
          before: { doublePeriods: row.doublePeriods },
          after: { doublePeriods: after.doublePeriods },
        },
        tx,
      );
      return after;
    });
  }
}
