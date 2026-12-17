/**
 * Phase B demo data: curriculum, teaching assignments, students with guardians and enrollment
 * history, ~8 weeks of daily attendance, admission enquiries/applications and corrections.
 *
 * Deterministic (seeded PRNG) and additive: runs only when the organization has no students.
 */
import type { AttendanceStatus, GuardianRelationship } from '@school/shared';
import { formatSequenceNumber } from '@school/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { addDays, fromDateOnly, toDateOnly, todayIn, weekdayOf } from '../../common/dates.js';
import { demoEmail } from './demo-organization.js';

/** Mulberry32 — small deterministic PRNG so every seed run produces the same data. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOY_NAMES = ['Ahmed', 'Ali', 'Hamza', 'Usman', 'Bilal', 'Hassan', 'Zain', 'Saad', 'Faisal', 'Ibrahim', 'Yusuf', 'Rayyan', 'Arham', 'Taha', 'Daniyal', 'Shayan', 'Haris', 'Musa', 'Abdullah', 'Umar'];
const GIRL_NAMES = ['Ayesha', 'Fatima', 'Zainab', 'Maryam', 'Hira', 'Sana', 'Iqra', 'Amna', 'Hafsa', 'Khadija', 'Noor', 'Eman', 'Areeba', 'Anaya', 'Mahnoor', 'Zoya', 'Alishba', 'Hoorain', 'Laiba', 'Rida'];
const FAMILY_NAMES = ['Khan', 'Ahmed', 'Malik', 'Qureshi', 'Sheikh', 'Butt', 'Chaudhry', 'Raza', 'Siddiqui', 'Hussain', 'Javed', 'Iqbal', 'Mirza', 'Abbasi', 'Rana', 'Hashmi', 'Baig', 'Shah', 'Akhtar', 'Zafar'];
const FATHER_NAMES = ['Imran', 'Tariq', 'Asif', 'Kashif', 'Naveed', 'Shahid', 'Adnan', 'Rizwan', 'Waqas', 'Zahid', 'Khalid', 'Nadeem'];
const MOTHER_NAMES = ['Saima', 'Rabia', 'Nadia', 'Huma', 'Shazia', 'Asma', 'Farah', 'Uzma', 'Sadia', 'Bushra', 'Lubna', 'Samina'];
const OCCUPATIONS = ['Engineer', 'Doctor', 'Teacher', 'Business owner', 'Banker', 'Civil servant', 'Accountant', 'Shopkeeper', 'Pharmacist', 'Architect'];
const CITIES: Record<string, string> = { MAIN: 'Lahore', NORTH: 'Islamabad', RIVER: 'Karachi' };
const STUDENTS_PER_SECTION: Record<string, number> = { MAIN: 14, NORTH: 10, RIVER: 8 };
const ATTENDANCE_DAYS = 40;

/** Curriculum per grade band (subject codes from the Phase A seed). */
function subjectsFor(grade: number): { code: string; periods: number; optional?: boolean }[] {
  const base = [
    { code: 'ENG', periods: 6 },
    { code: 'URD', periods: 5 },
    { code: 'MTH', periods: 6 },
    { code: 'ISL', periods: 3 },
  ];
  if (grade <= 5) return [...base, { code: 'SCI', periods: 5 }, { code: 'SST', periods: 3 }, { code: 'ART', periods: 2 }];
  if (grade <= 8) return [...base, { code: 'SCI', periods: 5 }, { code: 'SST', periods: 4 }, { code: 'CSC', periods: 2, optional: true }];
  return [...base, { code: 'PHY', periods: 5 }, { code: 'CHM', periods: 5 }, { code: 'BIO', periods: 4 }, { code: 'CSC', periods: 4, optional: true }];
}

export async function seedDemoStudents(prisma: PrismaClient, organizationId: string): Promise<{ created: boolean; students: number }> {
  if ((await prisma.student.count({ where: { organizationId } })) > 0) return { created: false, students: 0 };
  const rand = rng(20261202);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;

  const org = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
  const today = todayIn(org.timezone);
  const [years, campuses, subjects, holidays, settings] = await Promise.all([
    prisma.academicYear.findMany({ where: { organizationId }, orderBy: { startDate: 'asc' } }),
    prisma.campus.findMany({
      where: { organizationId },
      select: {
        id: true,
        code: true,
        classes: {
          select: { id: true, gradeLevel: true, sections: { select: { id: true, name: true, campusId: true, classId: true } } },
          orderBy: { gradeLevel: 'asc' },
        },
      },
    }),
    prisma.subject.findMany({ where: { organizationId }, select: { id: true, code: true } }),
    prisma.holiday.findMany({ where: { organizationId, isActive: true } }),
    prisma.schoolSettings.findUniqueOrThrow({ where: { organizationId }, select: { admissionNumberPrefix: true } }),
  ]);
  const current = years.find((y) => y.isCurrent) ?? years.at(-1)!;
  const previous = years.filter((y) => y.startDate < current.startDate).at(-1) ?? null;
  const subjectId = new Map(subjects.map((s) => [s.code, s.id]));
  const users = await prisma.user.findMany({
    where: { organizationId, email: { in: [demoEmail('teacher'), demoEmail('class.teacher'), demoEmail('campus.admin'), demoEmail('admissions')] } },
    select: { id: true, email: true },
  });
  const userId = (key: string) => users.find((u) => u.email === demoEmail(key))!.id;

  // ── Curriculum ────────────────────────────────────────────────────────────
  const classSubjects = campuses.flatMap((c) =>
    c.classes.flatMap((cls) =>
      subjectsFor(cls.gradeLevel)
        .filter((s) => subjectId.has(s.code))
        .map((s) => ({
          organizationId,
          campusId: c.id,
          classId: cls.id,
          subjectId: subjectId.get(s.code)!,
          periodsPerWeek: s.periods,
          isOptional: s.optional ?? false,
        })),
    ),
  );
  await prisma.classSubject.createMany({ data: classSubjects, skipDuplicates: true });

  // ── Teaching assignments (Main campus demo teachers) ──────────────────────
  const main = campuses.find((c) => c.code === 'MAIN')!;
  const g = (level: number, section: string) =>
    main.classes.find((c) => c.gradeLevel === level)!.sections.find((s) => s.name === section)!;
  await prisma.teachingAssignment.createMany({
    data: [
      { section: g(5, 'A'), subject: 'MTH', teacher: 'teacher', classTeacher: false },
      { section: g(5, 'B'), subject: 'MTH', teacher: 'teacher', classTeacher: false },
      { section: g(6, 'A'), subject: 'MTH', teacher: 'teacher', classTeacher: false },
      { section: g(5, 'A'), subject: null, teacher: 'class.teacher', classTeacher: true },
      { section: g(5, 'A'), subject: 'ENG', teacher: 'class.teacher', classTeacher: false },
    ].map((a) => ({
      organizationId,
      campusId: main.id,
      academicYearId: current.id,
      sectionId: a.section.id,
      subjectId: a.subject ? subjectId.get(a.subject)! : null,
      teacherId: userId(a.teacher),
      isClassTeacher: a.classTeacher,
    })),
  });

  // ── Students, guardians, enrollments ──────────────────────────────────────
  let sequence = 0;
  const admissionYear = Number(fromDateOnly(current.startDate).slice(0, 4));
  const enrollmentsBySection = new Map<string, { enrollmentId: string; studentId: string; campusId: string; seed: number }[]>();
  let total = 0;

  for (const campus of campuses) {
    const perSection = STUDENTS_PER_SECTION[campus.code] ?? 8;
    for (const cls of campus.classes) {
      for (const section of cls.sections) {
        const roster: { enrollmentId: string; studentId: string; campusId: string; seed: number }[] = [];
        for (let i = 0; i < perSection; i++) {
          const isGirl = rand() < 0.48;
          const family = pick(FAMILY_NAMES);
          const firstName = isGirl ? pick(GIRL_NAMES) : pick(BOY_NAMES);
          const birthYear = admissionYear - 5 - cls.gradeLevel;
          const dob = `${birthYear}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`;
          // Older students joined in the previous year and carry a promotion record.
          const returning = previous !== null && cls.gradeLevel > 1 && rand() < 0.8;
          const joined = returning ? previous : current;
          const admissionDate = fromDateOnly(joined.startDate);
          const fatherFirst = pick(FATHER_NAMES);
          const phone = `+92 3${Math.floor(rand() * 5)}${Math.floor(rand() * 10)} ${String(Math.floor(1000000 + rand() * 8999999))}`;
          sequence++;
          const father = await prisma.guardian.create({
            data: {
              organizationId,
              firstName: fatherFirst,
              lastName: family,
              phone,
              email: rand() < 0.6 ? `${fatherFirst}.${family}${sequence}@mail.demo`.toLowerCase() : null,
              occupation: pick(OCCUPATIONS),
            },
            select: { id: true },
          });
          const guardianLinks: { guardianId: string; relationship: GuardianRelationship; isPrimary: boolean }[] = [
            { guardianId: father.id, relationship: 'FATHER', isPrimary: true },
          ];
          if (rand() < 0.7) {
            const mother = await prisma.guardian.create({
              data: {
                organizationId,
                firstName: pick(MOTHER_NAMES),
                lastName: family,
                phone: `+92 3${Math.floor(rand() * 5)}${Math.floor(rand() * 10)} ${String(Math.floor(1000000 + rand() * 8999999))}`,
              },
              select: { id: true },
            });
            guardianLinks.push({ guardianId: mother.id, relationship: 'MOTHER', isPrimary: false });
          }
          const student = await prisma.student.create({
            data: {
              organizationId,
              campusId: campus.id,
              admissionNumber: formatSequenceNumber(settings.admissionNumberPrefix, Number(admissionDate.slice(0, 4)), sequence),
              firstName,
              lastName: family,
              gender: isGirl ? 'FEMALE' : 'MALE',
              dateOfBirth: toDateOnly(dob),
              nationality: 'Pakistani',
              religion: 'Islam',
              address: { line1: `House ${1 + Math.floor(rand() * 400)}, Street ${1 + Math.floor(rand() * 40)}`, city: CITIES[campus.code] ?? null, country: 'Pakistan' },
              admissionDate: toDateOnly(admissionDate),
              status: 'ACTIVE',
              guardians: {
                create: guardianLinks,
              },
            },
            select: { id: true },
          });
          if (returning && previous) {
            const prevClass = campus.classes.find((c) => c.gradeLevel === cls.gradeLevel - 1);
            const prevSection = prevClass?.sections.find((s) => s.name === section.name) ?? prevClass?.sections[0];
            if (prevClass && prevSection) {
              await prisma.enrollment.create({
                data: {
                  organizationId,
                  campusId: campus.id,
                  studentId: student.id,
                  academicYearId: previous.id,
                  classId: prevClass.id,
                  sectionId: prevSection.id,
                  rollNumber: i + 1,
                  status: 'PROMOTED',
                  startDate: previous.startDate,
                  endDate: current.startDate,
                  endReason: 'Promoted at year end',
                },
              });
            }
          }
          const enrollment = await prisma.enrollment.create({
            data: {
              organizationId,
              campusId: campus.id,
              studentId: student.id,
              academicYearId: current.id,
              classId: cls.id,
              sectionId: section.id,
              rollNumber: i + 1,
              startDate: current.startDate,
            },
            select: { id: true },
          });
          roster.push({ enrollmentId: enrollment.id, studentId: student.id, campusId: campus.id, seed: rand() });
          total++;
        }
        enrollmentsBySection.set(section.id, roster);
      }
    }
  }
  await prisma.$executeRaw`
    INSERT INTO "sequences" ("organization_id", "key", "value")
    VALUES (${organizationId}::uuid, ${`${settings.admissionNumberPrefix.toUpperCase()}:${admissionYear}`}, ${sequence})
    ON CONFLICT ("organization_id", "key") DO UPDATE SET "value" = GREATEST("sequences"."value", EXCLUDED."value")`;

  // ── Daily attendance for the last ATTENDANCE_DAYS school days ─────────────
  const isHoliday = (d: string) => holidays.some((h) => fromDateOnly(h.startDate) <= d && fromDateOnly(h.endDate) >= d);
  const days: string[] = [];
  for (let d = today; days.length < ATTENDANCE_DAYS && d >= fromDateOnly(current.startDate); d = addDays(d, -1)) {
    if (['SAT', 'SUN'].includes(weekdayOf(d)) || isHoliday(d)) continue;
    days.push(d);
  }
  const markerId = userId('campus.admin');
  const rows: {
    organizationId: string;
    campusId: string;
    sectionId: string;
    studentId: string;
    enrollmentId: string;
    date: Date;
    status: AttendanceStatus;
    markedById: string;
  }[] = [];
  for (const [sectionId, roster] of enrollmentsBySection) {
    for (const day of days) {
      if (day === today) continue; // leave today's register for the demo
      for (const s of roster) {
        // Each student has a stable attendance profile; a few chronic absentees show up as defaulters.
        const absentRate = s.seed < 0.08 ? 0.35 : s.seed < 0.25 ? 0.12 : 0.04;
        const r = rand();
        const status: AttendanceStatus = r < absentRate ? 'ABSENT' : r < absentRate + 0.04 ? 'LATE' : r < absentRate + 0.05 ? 'LEAVE' : r < absentRate + 0.055 ? 'HALF_DAY' : 'PRESENT';
        rows.push({ organizationId, campusId: s.campusId, sectionId, studentId: s.studentId, enrollmentId: s.enrollmentId, date: toDateOnly(day), status, markedById: markerId });
      }
    }
  }
  for (let i = 0; i < rows.length; i += 2000) {
    await prisma.studentAttendance.createMany({ data: rows.slice(i, i + 2000), skipDuplicates: true });
  }

  // A pending correction request from the class teacher for the principal to review.
  const g5a = enrollmentsBySection.get(g(5, 'A').id)!;
  const absent = await prisma.studentAttendance.findFirst({
    where: { sectionId: g(5, 'A').id, status: 'ABSENT', studentId: { in: g5a.map((s) => s.studentId) } },
    orderBy: { date: 'desc' },
  });
  if (absent) {
    await prisma.attendanceCorrection.create({
      data: {
        organizationId,
        campusId: absent.campusId,
        attendanceId: absent.id,
        currentStatus: absent.status,
        requestedStatus: 'LEAVE',
        reason: 'Guardian submitted a medical leave note after attendance was taken.',
        requestedById: userId('class.teacher'),
      },
    });
  }

  // ── Admissions pipeline (Main campus) ─────────────────────────────────────
  const officer = userId('admissions');
  const enquiryPlan = [
    { student: 'Rayyan Mirza', guardian: 'Adnan Mirza', grade: 1, status: 'NEW', source: 'Website' },
    { student: 'Anaya Baig', guardian: 'Huma Baig', grade: 3, status: 'CONTACTED', source: 'Walk-in' },
    { student: 'Musa Shah', guardian: 'Khalid Shah', grade: 6, status: 'FOLLOW_UP', source: 'Referral', followUp: addDays(today, 2) },
    { student: 'Laiba Akhtar', guardian: 'Asma Akhtar', grade: 2, status: 'FOLLOW_UP', source: 'Social media', followUp: addDays(today, -1) },
    { student: 'Haris Rana', guardian: 'Nadeem Rana', grade: 4, status: 'CLOSED', source: 'Phone' },
  ] as const;
  for (const e of enquiryPlan) {
    await prisma.admissionEnquiry.create({
      data: {
        organizationId,
        campusId: main.id,
        classId: main.classes.find((c) => c.gradeLevel === e.grade)!.id,
        studentName: e.student,
        guardianName: e.guardian,
        phone: `+92 300 ${String(Math.floor(1000000 + rand() * 8999999))}`,
        source: e.source,
        status: e.status,
        followUpDate: 'followUp' in e ? toDateOnly(e.followUp) : null,
        assignedToId: officer,
      },
    });
  }
  const applicationPlan = [
    { first: 'Zoya', last: 'Hashmi', gender: 'FEMALE', grade: 1, status: 'SUBMITTED' },
    { first: 'Arham', last: 'Abbasi', gender: 'MALE', grade: 2, status: 'SUBMITTED' },
    { first: 'Hoorain', last: 'Zafar', gender: 'FEMALE', grade: 4, status: 'UNDER_REVIEW' },
    { first: 'Taha', last: 'Butt', gender: 'MALE', grade: 7, status: 'UNDER_REVIEW' },
    { first: 'Mahnoor', last: 'Iqbal', gender: 'FEMALE', grade: 3, status: 'APPROVED' },
    { first: 'Daniyal', last: 'Javed', gender: 'MALE', grade: 5, status: 'WAITLISTED' },
    { first: 'Alishba', last: 'Raza', gender: 'FEMALE', grade: 9, status: 'REJECTED', reason: 'Entrance assessment below the required level.' },
  ] as const;
  let appSeq = 0;
  for (const a of applicationPlan) {
    const cls = main.classes.find((c) => c.gradeLevel === a.grade)!;
    const decided = a.status !== 'SUBMITTED' && a.status !== 'UNDER_REVIEW';
    await prisma.admissionApplication.create({
      data: {
        organizationId,
        campusId: main.id,
        academicYearId: current.id,
        classId: cls.id,
        applicationNumber: formatSequenceNumber('APP', Number(today.slice(0, 4)), ++appSeq),
        status: a.status,
        firstName: a.first,
        lastName: a.last,
        gender: a.gender,
        dateOfBirth: toDateOnly(`${admissionYear - 5 - a.grade}-06-15`),
        address: { city: 'Lahore', country: 'Pakistan' },
        guardian: { firstName: pick(FATHER_NAMES), lastName: a.last, phone: `+92 321 ${String(Math.floor(1000000 + rand() * 8999999))}`, relationship: 'FATHER', email: null, alternatePhone: null, nationalId: null, occupation: pick(OCCUPATIONS), address: { city: 'Lahore' } },
        previousSchool: a.grade > 1 ? { name: 'City Grammar School', lastClass: `Grade ${a.grade - 1}`, yearCompleted: admissionYear, reasonForLeaving: 'Relocation' } : undefined,
        decisionReason: 'reason' in a ? a.reason : null,
        reviewedById: decided ? userId('campus.admin') : null,
        reviewedAt: decided ? new Date() : null,
      },
    });
  }
  await prisma.$executeRaw`
    INSERT INTO "sequences" ("organization_id", "key", "value")
    VALUES (${organizationId}::uuid, ${`APP:${today.slice(0, 4)}`}, ${appSeq})
    ON CONFLICT ("organization_id", "key") DO UPDATE SET "value" = GREATEST("sequences"."value", EXCLUDED."value")`;

  await prisma.auditLog.create({
    data: {
      organizationId,
      action: 'IMPORT',
      module: 'students',
      entityType: 'ImportJob',
      actorName: 'System seed',
      summary: `Demo data: ${total} students with guardians, enrollment history and ${rows.length} attendance records`,
    },
  });
  return { created: true, students: total };
}

/**
 * Links the demo "student" sign-in account to a Grade 5 – A student at the Main campus so the
 * self-service features (quizzes, own results) can be tried. Idempotent; never relinks.
 */
export async function linkDemoStudentAccount(prisma: PrismaClient, organizationId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { email: demoEmail('student') }, select: { id: true } });
  if (!user) return null;
  if ((await prisma.student.count({ where: { userId: user.id } })) > 0) return null;
  const enrollment = await prisma.enrollment.findFirst({
    where: {
      status: 'ACTIVE',
      campus: { organizationId, code: 'MAIN' },
      academicYear: { isCurrent: true },
      schoolClass: { gradeLevel: 5 },
      section: { name: 'A' },
      student: { userId: null, deletedAt: null },
    },
    orderBy: [{ rollNumber: { sort: 'asc', nulls: 'last' } }],
    select: { student: { select: { id: true, firstName: true, lastName: true } } },
  });
  if (!enrollment) return null;
  await prisma.student.update({ where: { id: enrollment.student.id }, data: { userId: user.id } });
  return `${enrollment.student.firstName} ${enrollment.student.lastName}`;
}
