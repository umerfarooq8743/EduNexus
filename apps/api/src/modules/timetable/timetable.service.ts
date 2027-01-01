import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  WEEKDAYS,
  WEEKDAY_LABELS,
  backToBackPeriods,
  daysWithDoubleRoom,
  lessonsPerDayCap,
  overlapCliques,
  overlappingSlotIds,
  timesOverlap,
  toMinutes,
  type TeacherPeriodPreference,
  type TimedSlot,
  type Weekday,
} from '@school/shared';
import type { GenerateTimetableInput, MoveLessonInput, TimetableCheckQuery, TimetableListQuery } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { fullCampusIds } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { SolverUnavailableError, TimetableSolver, type SolverCourse, type SolverProblem, type SolverSlot, type SolverTeacher } from './timetable-solver.js';

export interface TimetableIssue {
  level: 'error' | 'warning';
  message: string;
}

interface Slot {
  id: string;
  periodId: string;
  /** Position among the shift's lesson periods that day (0 = first). */
  index: number;
  weekday: Weekday;
  startTime: string;
  endTime: string;
  /** The lesson right after it on the same day with no break between, if any. */
  next: string | null;
}

interface Course {
  id: string;
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  teacherId: string | null;
  demand: number;
  /** Double periods a week, each two of the `demand` lessons. */
  doubles: number;
  lab: boolean;
  slotIds: string[];
}

/** A teacher's rules at the campus, expanded to slot ids (marks cover every overlapping slot). */
interface TeacherRule {
  unavailable: Set<string>;
  avoid: Set<string>;
  preferred: Set<string>;
  maxPerDay: number | null;
  maxPerWeek: number | null;
}

const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;
const LIST_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  number: true,
  name: true,
  status: true,
  solverStatus: true,
  objective: true,
  solveMs: true,
  lessonCount: true,
  warnings: true,
  publishedAt: true,
  archivedAt: true,
  createdAt: true,
  campus: { select: { id: true, name: true } },
  academicYear: { select: { id: true, name: true } },
  createdBy: PERSON,
  publishedBy: PERSON,
} satisfies Prisma.TimetableSelect;

const ENTRY_SELECT = {
  id: true,
  sectionId: true,
  subjectId: true,
  teacherId: true,
  roomId: true,
  periodId: true,
  weekday: true,
  subject: { select: { id: true, name: true, code: true, color: true } },
  teacher: PERSON,
  room: { select: { id: true, name: true, code: true, isLab: true } },
} satisfies Prisma.TimetableEntrySelect;

const sectionLabel = (s: { name: string; schoolClass: { name: string } }) => `${s.schoolClass.name} – ${s.name}`;
const personName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
const dayOrder = (d: Weekday) => WEEKDAYS.indexOf(d);

@Injectable()
export class TimetableService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly solver: TimetableSolver,
  ) {}

  private assertCampus(scope: DataScope, campusId: string) {
    if (!fullCampusIds(scope).includes(campusId)) throw new NotFoundException('Campus not found.');
  }

  /** Everything the solver needs, plus the problems found before solving. */
  private async build(organizationId: string, campusId: string, academicYearId: string) {
    const year = await this.prisma.academicYear.findFirst({ where: { id: academicYearId, organizationId }, select: { id: true, name: true, startDate: true } });
    if (!year) throw new NotFoundException('Academic year not found.');
    const [sections, shifts, labs, availability] = await Promise.all([
      this.prisma.section.findMany({
        where: { campusId, isActive: true, schoolClass: { isActive: true } },
        select: { id: true, name: true, classId: true, roomId: true, shiftId: true, schoolClass: { select: { name: true, gradeLevel: true } } },
        orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { name: 'asc' }],
      }),
      this.prisma.shift.findMany({
        where: { campusId, isActive: true },
        // Breaks and assemblies too: a double period never spans one.
        select: { id: true, name: true, workingDays: true, periods: { where: { isActive: true }, select: { id: true, name: true, kind: true, startTime: true, endTime: true }, orderBy: { sortOrder: 'asc' } } },
      }),
      this.prisma.room.findMany({ where: { campusId, isActive: true, isLab: true }, select: { id: true, name: true }, orderBy: { code: 'asc' } }),
      this.prisma.teacherAvailability.findMany({
        where: { campusId },
        select: { teacherId: true, maxPeriodsPerDay: true, maxPeriodsPerWeek: true, slots: { select: { periodId: true, weekday: true, preference: true } } },
      }),
    ]);
    const classIds = [...new Set(sections.map((s) => s.classId))];
    const [classSubjects, assignments] = await Promise.all([
      this.prisma.classSubject.findMany({
        where: { campusId, classId: { in: classIds }, subject: { isActive: true }, periodsPerWeek: { gt: 0 } },
        select: { classId: true, periodsPerWeek: true, doublePeriods: true, subject: { select: { id: true, name: true, requiresLab: true } } },
      }),
      this.prisma.teachingAssignment.findMany({
        where: { campusId, academicYearId, subjectId: { not: null }, sectionId: { in: sections.map((s) => s.id) } },
        select: { sectionId: true, subjectId: true, teacherId: true, teacher: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const issues: TimetableIssue[] = [];
    const shiftById = new Map(shifts.map((s) => [s.id, s]));
    const slots: Slot[] = [];
    const slotsByShift = new Map<string, Slot[]>();
    const lessonPeriods = new Map<string, { startTime: string; endTime: string }>();
    for (const sh of shifts) {
      const days = [...sh.workingDays].sort((a, b) => dayOrder(a) - dayOrder(b));
      const lessonsOnly = sh.periods.filter((p) => p.kind === 'LESSON');
      const next = backToBackPeriods(sh.periods);
      for (const p of lessonsOnly) lessonPeriods.set(p.id, p);
      const list = days.flatMap((weekday) =>
        lessonsOnly.map((p, index) => {
          const after = next.get(p.id);
          return { id: `${p.id}:${weekday}`, periodId: p.id, index, weekday, startTime: p.startTime, endTime: p.endTime, next: after ? `${after}:${weekday}` : null };
        }),
      );
      slotsByShift.set(sh.id, list);
      slots.push(...list);
    }

    // Teacher rules: a marked period stands for its time, so it also covers overlapping periods of other shifts.
    const rules = new Map<string, TeacherRule>();
    for (const a of availability) {
      const marks = (pref: TeacherPeriodPreference): TimedSlot[] =>
        a.slots.flatMap((s) => {
          const p = s.preference === pref ? lessonPeriods.get(s.periodId) : undefined;
          return p ? [{ id: `${s.periodId}:${s.weekday}`, weekday: s.weekday, startTime: p.startTime, endTime: p.endTime }] : [];
        });
      const unavailable = overlappingSlotIds(marks('UNAVAILABLE'), slots);
      const soft = (pref: TeacherPeriodPreference) => new Set([...overlappingSlotIds(marks(pref), slots)].filter((id) => !unavailable.has(id)));
      rules.set(a.teacherId, { unavailable, avoid: soft('AVOID'), preferred: soft('PREFERRED'), maxPerDay: a.maxPeriodsPerDay, maxPerWeek: a.maxPeriodsPerWeek });
    }

    if (sections.length === 0) issues.push({ level: 'error', message: 'This campus has no active sections.' });
    const teacherOf = new Map<string, { id: string; name: string }>();
    const doubled = new Set<string>();
    for (const a of assignments) {
      const key = `${a.sectionId}:${a.subjectId}`;
      if (teacherOf.has(key)) doubled.add(key);
      else teacherOf.set(key, { id: a.teacherId, name: personName(a.teacher) });
    }

    const courses: Course[] = [];
    const missingTeacher: string[] = [];
    for (const sec of sections) {
      const label = sectionLabel(sec);
      const shift = sec.shiftId ? shiftById.get(sec.shiftId) : undefined;
      if (!shift) {
        issues.push({ level: 'error', message: `${label} has no active shift, so it has no periods. Set its shift in master data.` });
        continue;
      }
      const secSlots = slotsByShift.get(shift.id) ?? [];
      if (secSlots.length === 0) {
        issues.push({ level: 'error', message: `The ${shift.name} shift of ${label} has no lesson periods or working days.` });
        continue;
      }
      const subjects = classSubjects.filter((cs) => cs.classId === sec.classId);
      if (subjects.length === 0) {
        issues.push({ level: 'warning', message: `${label} has no curriculum subjects, so it gets no lessons.` });
        continue;
      }
      const demand = subjects.reduce((a, cs) => a + cs.periodsPerWeek, 0);
      if (demand > secSlots.length) issues.push({ level: 'error', message: `${label} needs ${demand} lessons a week but has only ${secSlots.length} lesson periods.` });
      for (const cs of subjects) {
        const key = `${sec.id}:${cs.subject.id}`;
        const teacher = teacherOf.get(key) ?? null;
        if (!teacher) missingTeacher.push(`${label} ${cs.subject.name}`);
        if (doubled.has(key)) issues.push({ level: 'warning', message: `${label} ${cs.subject.name} has more than one teacher; ${teacher?.name} is used.` });
        if (cs.periodsPerWeek > secSlots.length) issues.push({ level: 'error', message: `${label} ${cs.subject.name} needs more lessons than the week has.` });
        if (cs.doublePeriods > 0) {
          const blocked = (teacher && rules.get(teacher.id)?.unavailable) || new Set<string>();
          const room = daysWithDoubleRoom(secSlots, blocked);
          if (2 * cs.doublePeriods > cs.periodsPerWeek) {
            issues.push({ level: 'error', message: `${label} ${cs.subject.name} has ${plural(cs.doublePeriods, 'double period')} (${2 * cs.doublePeriods} lessons) but only ${cs.periodsPerWeek} periods a week.` });
          } else if (room < cs.doublePeriods) {
            const free = blocked.size ? ` when ${teacher!.name} is free` : '';
            issues.push({ level: 'error', message: `${label} ${cs.subject.name} needs ${plural(cs.doublePeriods, 'double period')} on different days, but only ${plural(room, 'day')} ${room === 1 ? 'has' : 'have'} two lessons in a row with no break between${free}.` });
          }
        }
        courses.push({
          id: key,
          sectionId: sec.id,
          sectionName: label,
          subjectId: cs.subject.id,
          subjectName: cs.subject.name,
          teacherId: teacher?.id ?? null,
          demand: cs.periodsPerWeek,
          doubles: cs.doublePeriods,
          lab: cs.subject.requiresLab,
          slotIds: secSlots.map((s) => s.id),
        });
      }
    }
    if (missingTeacher.length) {
      const shown = missingTeacher.slice(0, 6).join(', ');
      issues.push({ level: 'warning', message: `${missingTeacher.length} subject${missingTeacher.length === 1 ? ' has' : 's have'} no teacher yet and will be scheduled without one: ${shown}${missingTeacher.length > 6 ? ', …' : ''}.` });
    }

    // A teacher can't teach more lessons than there are distinct moments in their sections' shifts, outside
    // the times they are unavailable, nor more than their part-time limits allow.
    const cliques = overlapCliques(slots);
    const teacherNames = new Map([...teacherOf.values()].map((t) => [t.id, t.name]));
    const slotById = new Map(slots.map((s) => [s.id, s]));
    const load = new Map<string, number>();
    for (const c of courses) if (c.teacherId) load.set(c.teacherId, (load.get(c.teacherId) ?? 0) + c.demand);
    for (const [teacherId, lessons] of load) {
      const name = teacherNames.get(teacherId) ?? 'A teacher';
      const rule = rules.get(teacherId);
      const off = rule?.unavailable ?? new Set<string>();
      const reachable = new Set(courses.filter((c) => c.teacherId === teacherId).flatMap((c) => c.slotIds.filter((id) => !off.has(id))));
      const moments = cliques.filter((g) => g.some((id) => reachable.has(id))).length;
      if (lessons > moments) {
        issues.push({
          level: 'error',
          message: off.size
            ? `${name} would teach ${lessons} lessons a week but is available for only ${plural(moments, 'period')}.`
            : `${name} would teach ${lessons} lessons a week but there are only ${moments} periods.`,
        });
        continue;
      }
      if (rule?.maxPerWeek && lessons > rule.maxPerWeek) {
        issues.push({ level: 'error', message: `${name} would teach ${lessons} lessons a week, more than their limit of ${rule.maxPerWeek}.` });
        continue;
      }
      if (rule?.maxPerDay) {
        const days = new Set([...reachable].map((id) => slotById.get(id)!.weekday)).size;
        if (lessons > rule.maxPerDay * days) {
          issues.push({ level: 'error', message: `${name} would teach ${lessons} lessons a week but may teach at most ${rule.maxPerDay} a day on ${plural(days, 'day')} (${rule.maxPerDay * days}).` });
          continue;
        }
      }
      if (off.size) {
        for (const c of courses.filter((x) => x.teacherId === teacherId)) {
          const free = c.slotIds.filter((id) => !off.has(id)).length;
          if (c.demand > free) issues.push({ level: 'error', message: `${c.sectionName} ${c.subjectName} needs ${c.demand} lessons a week but ${name} is free for only ${free} of its periods.` });
        }
      }
    }
    const labDemand = courses.filter((c) => c.lab).reduce((a, c) => a + c.demand, 0);
    if (labDemand > 0 && labs.length === 0) issues.push({ level: 'error', message: 'Some subjects need a laboratory, but the campus has no lab rooms.' });
    else if (labDemand > labs.length * cliques.length) issues.push({ level: 'error', message: `Lab subjects need ${labDemand} lab lessons a week, more than ${labs.length} lab room(s) can hold.` });

    // Only teachers who teach here this year have rules that matter.
    const used = new Map([...rules].filter(([id]) => load.has(id)));
    return { year, sections, slots, courses, cliques, labs, issues, rules: used, teacherNames };
  }

  async check(scope: DataScope, q: TimetableCheckQuery) {
    this.assertCampus(scope, q.campusId);
    const b = await this.build(scope.organizationId, q.campusId, q.academicYearId);
    return {
      sections: b.sections.length,
      courses: b.courses.length,
      lessons: b.courses.reduce((a, c) => a + c.demand, 0),
      teachers: new Set(b.courses.map((c) => c.teacherId).filter(Boolean)).size,
      lessonSlots: b.slots.length,
      labRooms: b.labs.length,
      /** Teachers of this timetable whose availability rules or limits the solver respects. */
      teachersWithRules: b.rules.size,
      /** Double periods a week across all sections. */
      doublePeriods: b.courses.reduce((a, c) => a + c.doubles, 0),
      issues: b.issues,
      canGenerate: !b.issues.some((i) => i.level === 'error'),
    };
  }

  async generate(scope: DataScope, user: AuthenticatedUser, input: GenerateTimetableInput) {
    this.assertCampus(scope, input.campusId);
    const b = await this.build(scope.organizationId, input.campusId, input.academicYearId);
    const errors = b.issues.filter((i) => i.level === 'error');
    if (errors.length) {
      throw new BadRequestException({ message: `The timetable can't be generated yet: ${errors[0]!.message}`, issues: errors.map((e) => ({ path: [], message: e.message })) });
    }
    if (b.courses.length === 0) throw new BadRequestException('There is nothing to schedule: no section has curriculum subjects.');

    const days = new Map<string, number>();
    for (const c of b.courses) days.set(c.id, new Set(c.slotIds.map((id) => id.split(':')[1])).size);
    const problem: SolverProblem = {
      timeLimitSeconds: input.timeLimitSeconds,
      slots: b.slots.map<SolverSlot>((s) => ({ id: s.id, day: dayOrder(s.weekday), index: s.index, next: s.next })),
      cliques: b.cliques,
      labRooms: b.labs.length,
      courses: b.courses.map<SolverCourse>((c) => ({
        id: c.id,
        section: c.sectionId,
        teacher: c.teacherId,
        demand: c.demand,
        lab: c.lab,
        slots: c.slotIds,
        // A double period is one session of two lessons.
        maxPerDay: lessonsPerDayCap(c.demand - c.doubles, days.get(c.id) ?? 1),
        doubles: c.doubles,
      })),
      teachers: [...b.rules].map<SolverTeacher>(([id, r]) => ({
        id,
        unavailable: [...r.unavailable],
        avoid: [...r.avoid],
        preferred: [...r.preferred],
        maxPerDay: r.maxPerDay,
        maxPerWeek: r.maxPerWeek,
      })),
    };

    let answer;
    try {
      answer = await this.solver.solve(problem);
    } catch (e) {
      if (e instanceof SolverUnavailableError) throw new ServiceUnavailableException(e.message);
      throw e;
    }
    if (answer.status === 'INFEASIBLE') {
      // Name the teachers whose availability and the subjects whose double periods make it impossible.
      const teachers = (answer.conflicts?.teachers ?? []).map((id) => b.teacherNames.get(id) ?? 'a teacher');
      const doubles = (answer.conflicts?.doubles ?? []).map((id) => {
        const c = b.courses.find((x) => x.id === id);
        return c ? `${c.sectionName} ${c.subjectName}` : 'a subject';
      });
      if (teachers.length || doubles.length) {
        const causes = [
          ...(teachers.length ? [`the availability of ${list(teachers)} (unavailable periods or period limits)`] : []),
          ...(doubles.length ? [`the double periods of ${list(doubles)}`] : []),
        ];
        throw new UnprocessableEntityException(
          `No timetable can satisfy every rule because of ${causes.join(' together with ')}. Free more of those periods, raise the limits, reduce the double periods or give some of the classes to another teacher, then try again.`,
        );
      }
      throw new UnprocessableEntityException(
        'No timetable can satisfy every rule (lessons per week, one lesson per section and teacher at a time, at most the needed lessons per day, lab rooms). Reduce periods per week, add periods or spread a teacher’s classes, then try again.',
      );
    }
    if (answer.status === 'UNKNOWN') throw new UnprocessableEntityException(`The solver found no timetable within ${input.timeLimitSeconds} seconds. Try a longer time limit.`);
    if (answer.status !== 'OPTIMAL' && answer.status !== 'FEASIBLE') throw new InternalServerErrorException('The timetable solver could not process this campus.');

    const slotById = new Map(b.slots.map((s) => [s.id, s]));
    const courseById = new Map(b.courses.map((c) => [c.id, c]));
    const homeRoom = new Map(b.sections.map((s) => [s.id, s.roomId]));
    const lessons = answer.lessons.map((l) => ({ course: courseById.get(l.course)!, slot: slotById.get(l.slot)! }));
    if (lessons.length !== b.courses.reduce((a, c) => a + c.demand, 0)) throw new InternalServerErrorException('The solver returned an incomplete timetable.');

    // Lab rooms: interval colouring per weekday (CP-SAT already guarantees enough labs at every moment).
    const labRoom = new Map<(typeof lessons)[number], string>();
    for (const day of WEEKDAYS) {
      const dayLabs = lessons.filter((l) => l.course.lab && l.slot.weekday === day).sort((a, b2) => toMinutes(a.slot.startTime) - toMinutes(b2.slot.startTime));
      const busyUntil = new Map<string, number>();
      for (const l of dayLabs) {
        const room = b.labs.find((r) => (busyUntil.get(r.id) ?? 0) <= toMinutes(l.slot.startTime));
        if (!room) throw new InternalServerErrorException('Lab rooms could not be assigned.');
        busyUntil.set(room.id, toMinutes(l.slot.endTime));
        labRoom.set(l, room.id);
      }
    }

    const warnings = b.issues.filter((i) => i.level === 'warning').map((i) => i.message);
    const created = await this.prisma.$transaction(
      async (tx) => {
        const number = await nextSequenceNumber(tx, scope.organizationId, 'TT', b.year.startDate.getUTCFullYear());
        const t = await tx.timetable.create({
          data: {
            organizationId: scope.organizationId,
            campusId: input.campusId,
            academicYearId: input.academicYearId,
            number,
            name: input.name,
            solverStatus: answer.status,
            objective: answer.objective === null ? null : Math.round(answer.objective),
            solveMs: answer.wallTimeMs,
            lessonCount: lessons.length,
            warnings,
            createdById: user.id,
          },
          select: { id: true, number: true },
        });
        await tx.timetableEntry.createMany({
          data: lessons.map((l) => ({
            timetableId: t.id,
            sectionId: l.course.sectionId,
            subjectId: l.course.subjectId,
            teacherId: l.course.teacherId,
            roomId: labRoom.get(l) ?? homeRoom.get(l.course.sectionId) ?? null,
            periodId: l.slot.periodId,
            weekday: l.slot.weekday,
          })),
        });
        await this.audit.record(
          {
            action: 'GENERATE',
            module: 'timetable',
            entityType: 'Timetable',
            entityId: t.id,
            campusId: input.campusId,
            summary: `Generated timetable ${number} (${input.name}): ${lessons.length} lessons, ${answer.status.toLowerCase()} in ${(answer.wallTimeMs / 1000).toFixed(1)} s`,
          },
          tx,
        );
        return t;
      },
      { timeout: 60_000 },
    );
    return { id: created.id, number: created.number, lessonCount: lessons.length, solverStatus: answer.status, solveMs: answer.wallTimeMs, warnings };
  }

  async list(scope: DataScope, q: TimetableListQuery) {
    const campusIds = fullCampusIds(scope);
    const where: Prisma.TimetableWhereInput = {
      organizationId: scope.organizationId,
      campusId: q.campusId ? (campusIds.includes(q.campusId) ? q.campusId : '00000000-0000-0000-0000-000000000000') : { in: campusIds },
      ...(q.academicYearId ? { academicYearId: q.academicYearId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { number: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.timetable.findMany({ where, select: LIST_SELECT, orderBy: orderByFor(q, ['createdAt', 'name', 'number'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.timetable.count({ where }),
    ]);
    return paginated(items.map((i) => present(i)), total, q);
  }

  private async load(scope: DataScope, id: string) {
    const t = await this.prisma.timetable.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: fullCampusIds(scope) } }, select: LIST_SELECT });
    if (!t) throw new NotFoundException('Timetable not found.');
    return t;
  }

  async get(scope: DataScope, access: AccessContext, id: string) {
    const t = await this.load(scope, id);
    const [entries, sections, shifts] = await Promise.all([
      this.prisma.timetableEntry.findMany({ where: { timetableId: id }, select: ENTRY_SELECT }),
      this.prisma.section.findMany({
        where: { id: { in: (await this.prisma.timetableEntry.findMany({ where: { timetableId: id }, select: { sectionId: true }, distinct: ['sectionId'] })).map((e) => e.sectionId) } },
        select: { id: true, name: true, shiftId: true, schoolClass: { select: { name: true, gradeLevel: true } } },
        orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { name: 'asc' }],
      }),
      this.prisma.shift.findMany({
        where: { campusId: t.campusId },
        select: { id: true, name: true, workingDays: true, periods: { where: { isActive: true }, select: { id: true, name: true, kind: true, startTime: true, endTime: true }, orderBy: { sortOrder: 'asc' } } },
      }),
    ]);
    const teachers = new Map<string, { id: string; name: string }>();
    for (const e of entries) if (e.teacher) teachers.set(e.teacher.id, { id: e.teacher.id, name: personName(e.teacher) });
    const draft = t.status === 'DRAFT';
    return {
      ...present(t),
      entries,
      sections: sections.map((s) => ({ id: s.id, name: sectionLabel(s), shiftId: s.shiftId })),
      teachers: [...teachers.values()].sort((a, b) => a.name.localeCompare(b.name)),
      shifts: shifts.map((s) => ({ ...s, workingDays: [...s.workingDays].sort((a, b) => dayOrder(a) - dayOrder(b)) })),
      canEdit: draft && access.hasAtCampus('timetable:edit', t.campusId),
      canPublish: draft && access.hasAtCampus('timetable:approve', t.campusId),
      canDelete: draft && access.hasAtCampus('timetable:delete', t.campusId),
    };
  }

  /** Move one lesson of a draft, refusing any clash. */
  async move(scope: DataScope, id: string, entryId: string, input: MoveLessonInput) {
    const t = await this.load(scope, id);
    if (t.status !== 'DRAFT') throw new ConflictException('Only draft timetables can be changed.');
    const entry = await this.prisma.timetableEntry.findFirst({
      where: { id: entryId, timetableId: id },
      select: { ...ENTRY_SELECT, section: { select: { name: true, shiftId: true, schoolClass: { select: { name: true } } } }, period: { select: { name: true, startTime: true, endTime: true } } },
    });
    if (!entry) throw new NotFoundException('Lesson not found.');
    const label = sectionLabel(entry.section);
    const period = await this.prisma.periodDefinition.findFirst({
      where: { id: input.periodId, shiftId: entry.section.shiftId ?? undefined, kind: 'LESSON', isActive: true },
      select: { id: true, name: true, startTime: true, endTime: true, shift: { select: { workingDays: true } } },
    });
    if (!period || !entry.section.shiftId) throw new BadRequestException(`That period isn’t a lesson period of ${label}’s shift.`);
    if (!period.shift.workingDays.includes(input.weekday)) throw new BadRequestException(`${WEEKDAY_LABELS[input.weekday]} isn’t a working day for ${label}.`);
    if (entry.weekday === input.weekday && entry.periodId === input.periodId) return this.entry(entryId);
    const where = `${WEEKDAY_LABELS[input.weekday]} ${period.name}`;

    const taken = await this.prisma.timetableEntry.findFirst({ where: { timetableId: id, sectionId: entry.sectionId, weekday: input.weekday, periodId: input.periodId }, select: { subject: { select: { name: true } } } });
    if (taken) throw new ConflictException(`${label} already has ${taken.subject.name} on ${where}.`);
    const sameDay = await this.prisma.timetableEntry.findMany({
      where: { timetableId: id, weekday: input.weekday, id: { not: entryId }, OR: [...(entry.teacherId ? [{ teacherId: entry.teacherId }] : []), ...(entry.roomId ? [{ roomId: entry.roomId }] : [])] },
      select: { teacherId: true, roomId: true, period: { select: { startTime: true, endTime: true } }, section: { select: { name: true, schoolClass: { select: { name: true } } } } },
    });
    const clash = sameDay.filter((o) => timesOverlap(o.period, period));
    const teacherClash = entry.teacherId ? clash.find((o) => o.teacherId === entry.teacherId) : undefined;
    if (teacherClash && entry.teacher) throw new ConflictException(`${personName(entry.teacher)} already teaches ${sectionLabel(teacherClash.section)} on ${where}.`);
    if (entry.teacherId && entry.teacher) {
      // The teacher's availability holds for manual moves too: never into an unavailable time or past the daily limit.
      const rule = await this.prisma.teacherAvailability.findUnique({
        where: { campusId_teacherId: { campusId: t.campusId, teacherId: entry.teacherId } },
        select: { maxPeriodsPerDay: true, slots: { where: { weekday: input.weekday, preference: 'UNAVAILABLE' }, select: { period: { select: { startTime: true, endTime: true } } } } },
      });
      if (rule?.slots.some((s) => timesOverlap(s.period, period))) throw new ConflictException(`${personName(entry.teacher)} is unavailable on ${where}.`);
      if (rule?.maxPeriodsPerDay && entry.weekday !== input.weekday) {
        const that = await this.prisma.timetableEntry.count({ where: { timetableId: id, teacherId: entry.teacherId, weekday: input.weekday } });
        if (that + 1 > rule.maxPeriodsPerDay) throw new ConflictException(`${personName(entry.teacher)} teaches at most ${rule.maxPeriodsPerDay} periods a day and already has ${that} on ${WEEKDAY_LABELS[input.weekday]}.`);
      }
    }
    let roomId = entry.roomId;
    if (entry.room?.isLab && clash.some((o) => o.roomId === entry.roomId)) {
      const labs = await this.prisma.room.findMany({ where: { campusId: t.campusId, isActive: true, isLab: true }, select: { id: true } });
      const busy = await this.prisma.timetableEntry.findMany({ where: { timetableId: id, weekday: input.weekday, roomId: { in: labs.map((l) => l.id) }, id: { not: entryId } }, select: { roomId: true, period: { select: { startTime: true, endTime: true } } } });
      const free = labs.find((l) => !busy.some((b) => b.roomId === l.id && timesOverlap(b.period, period)));
      if (!free) throw new ConflictException(`No lab room is free on ${where}.`);
      roomId = free.id;
    } else if (!entry.room?.isLab && entry.roomId && clash.some((o) => o.roomId === entry.roomId)) {
      throw new ConflictException(`${entry.room?.name ?? 'The room'} is already in use on ${where}.`);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.timetableEntry.update({ where: { id: entryId }, data: { weekday: input.weekday, periodId: input.periodId, roomId } });
        await this.audit.record(
          {
            action: 'UPDATE',
            module: 'timetable',
            entityType: 'TimetableEntry',
            entityId: entryId,
            campusId: t.campusId,
            summary: `Moved ${label} ${entry.subject.name} from ${WEEKDAY_LABELS[entry.weekday]} ${entry.period.name} to ${where} in ${t.number}`,
          },
          tx,
        );
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(`${label} already has a lesson on ${where}.`);
      throw e;
    }
    return this.entry(entryId);
  }

  private entry(id: string) {
    return this.prisma.timetableEntry.findUniqueOrThrow({ where: { id }, select: ENTRY_SELECT });
  }

  async publish(scope: DataScope, user: AuthenticatedUser, id: string) {
    const t = await this.load(scope, id);
    if (t.status !== 'DRAFT') throw new ConflictException('Only a draft can be published.');
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const previous = await tx.timetable.findMany({ where: { campusId: t.campusId, academicYearId: t.academicYearId, status: 'PUBLISHED' }, select: { id: true, number: true } });
      if (previous.length) await tx.timetable.updateMany({ where: { id: { in: previous.map((p) => p.id) } }, data: { status: 'ARCHIVED', archivedAt: now } });
      const done = await tx.timetable.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'PUBLISHED', publishedAt: now, publishedById: user.id } });
      if (done.count === 0) throw new ConflictException('This timetable was changed by someone else. Reload and try again.');
      await this.audit.record(
        {
          action: 'PUBLISH',
          module: 'timetable',
          entityType: 'Timetable',
          entityId: id,
          campusId: t.campusId,
          summary: `Published timetable ${t.number} (${t.name})${previous.length ? `, replacing ${previous.map((p) => p.number).join(', ')}` : ''}`,
        },
        tx,
      );
    });
    return present(await this.load(scope, id));
  }

  async remove(scope: DataScope, id: string) {
    const t = await this.load(scope, id);
    if (t.status !== 'DRAFT') throw new ConflictException('Published timetables are kept; publish a new one to replace it.');
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.timetable.deleteMany({ where: { id, status: 'DRAFT' } });
      if (done.count === 0) throw new ConflictException('This timetable is no longer a draft.');
      await this.audit.record({ action: 'DELETE', module: 'timetable', entityType: 'Timetable', entityId: id, campusId: t.campusId, summary: `Deleted draft timetable ${t.number} (${t.name})` }, tx);
    });
  }

  /** The signed-in teacher's or student's lessons from the published timetable of the current year. */
  async mine(organizationId: string, user: AuthenticatedUser) {
    const year = await this.prisma.academicYear.findFirst({ where: { organizationId, isCurrent: true }, select: { id: true, name: true } });
    if (!year) return { kind: 'none' as const, year: null, entries: [], shifts: [] };
    const student = await this.prisma.student.findFirst({
      where: { organizationId, userId: user.id },
      select: { enrollments: { where: { academicYearId: year.id, status: 'ACTIVE' }, select: { sectionId: true }, take: 1 } },
    });
    const sectionId = student?.enrollments[0]?.sectionId;
    const where: Prisma.TimetableEntryWhereInput = {
      timetable: { organizationId, academicYearId: year.id, status: 'PUBLISHED' },
      ...(sectionId ? { sectionId } : { teacherId: user.id }),
    };
    const entries = await this.prisma.timetableEntry.findMany({
      where,
      select: { ...ENTRY_SELECT, section: { select: { id: true, name: true, schoolClass: { select: { name: true } } } }, timetable: { select: { campusId: true } } },
    });
    const campusIds = [...new Set(entries.map((e) => e.timetable.campusId))];
    const shifts = await this.prisma.shift.findMany({
      where: { campusId: { in: campusIds } },
      select: { id: true, name: true, workingDays: true, periods: { where: { isActive: true }, select: { id: true, name: true, kind: true, startTime: true, endTime: true }, orderBy: { sortOrder: 'asc' } } },
    });
    return {
      kind: sectionId ? ('student' as const) : ('teacher' as const),
      year,
      entries: entries.map(({ section, timetable: _t, ...e }) => ({ ...e, sectionName: sectionLabel(section) })),
      shifts: shifts.map((s) => ({ ...s, workingDays: [...s.workingDays].sort((a, b) => dayOrder(a) - dayOrder(b)) })),
    };
  }
}
