import { workingDates, type Weekday } from '@school/shared';
import { addDays as addDaysIso } from '../../common/dates.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { DEMO_USERS, demoEmail } from './demo-organization.js';

const LEAVE_TYPES = [
  { code: 'CL', name: 'Casual leave', daysPerYear: 10, isPaid: true },
  { code: 'SL', name: 'Sick leave', daysPerYear: 8, isPaid: true },
  { code: 'AL', name: 'Annual leave', daysPerYear: 14, isPaid: true },
  { code: 'UL', name: 'Unpaid leave', daysPerYear: 0, isPaid: false },
];

const PAY_COMPONENTS = [
  { code: 'HRA', name: 'House rent allowance', type: 'EARNING', sortOrder: 1 },
  { code: 'CONV', name: 'Conveyance allowance', type: 'EARNING', sortOrder: 2 },
  { code: 'MED', name: 'Medical allowance', type: 'EARNING', sortOrder: 3 },
  { code: 'PF', name: 'Provident fund', type: 'DEDUCTION', sortOrder: 10 },
  { code: 'TAX', name: 'Income tax', type: 'DEDUCTION', sortOrder: 11, isIncomeTax: true },
] as const;

/** Designation and basic salary for each demo role. */
const ROLE_JOB: Record<string, { designation: string | null; basic: number }> = {
  organization_admin: { designation: null, basic: 220000 },
  school_administrator: { designation: null, basic: 160000 },
  campus_administrator: { designation: null, basic: 130000 },
  principal: { designation: 'PRIN', basic: 180000 },
  vice_principal: { designation: 'VPRIN', basic: 140000 },
  accountant: { designation: 'ACCT', basic: 85000 },
  finance_manager: { designation: 'ACCT', basic: 150000 },
  hr_manager: { designation: 'HRO', basic: 120000 },
  teacher: { designation: 'TCH', basic: 72000 },
  class_teacher: { designation: 'STCH', basic: 90000 },
  examination_controller: { designation: 'STCH', basic: 95000 },
  admission_officer: { designation: 'RCPT', basic: 55000 },
  receptionist: { designation: 'RCPT', basic: 45000 },
  librarian: { designation: 'LIB', basic: 50000 },
  transport_manager: { designation: 'DRV', basic: 48000 },
  inventory_manager: { designation: null, basic: 52000 },
};

const EXTRA_FIRST = ['Saima', 'Kashif', 'Nida', 'Usman', 'Farah', 'Adeel', 'Mehwish', 'Hamza'];
const EXTRA_LAST = ['Iqbal', 'Siddiqui', 'Butt', 'Chaudhry', 'Malik', 'Hashmi', 'Qureshi', 'Mirza'];
const TEACHING_DEPTS = ['SCI', 'MATH', 'LANG', 'HUM', 'ARTS'];

/** Only the demo campuses get demo staff (not campuses added later, e.g. by end-to-end tests). */
const DEMO_CAMPUS_CODES = ['MAIN', 'NORTH', 'RIVER'];

const round100 = (n: number) => Math.round(n / 100) * 100;

/**
 * Employees (one per demo staff account, linked to it, plus eight teachers per campus without accounts), their
 * salaries, leave types, pay components, three weeks of staff attendance at the main campus and a few leave
 * requests. Additive: skipped entirely when the organization already has employees. No payroll runs are seeded;
 * they are prepared and finalized in the app so every journal is a real posting.
 */
export async function seedDemoHr(
  prisma: PrismaClient,
  organizationId: string,
  today: string,
): Promise<{ employees: number; attendance: number } | null> {
  if (await prisma.employee.count({ where: { organizationId } })) return null;
  await prisma.leaveType.createMany({
    data: LEAVE_TYPES.map((t) => ({ organizationId, ...t })),
    skipDuplicates: true,
  });
  await prisma.payComponent.createMany({
    data: PAY_COMPONENTS.map((c) => ({ organizationId, ...c })),
    skipDuplicates: true,
  });
  const [components, designations, departments, campuses, users, settings, hrUser] =
    await Promise.all([
      prisma.payComponent.findMany({ where: { organizationId }, select: { id: true, code: true } }),
      prisma.designation.findMany({
        where: { organizationId },
        select: { id: true, code: true, departmentId: true },
      }),
      prisma.department.findMany({ where: { organizationId }, select: { id: true, code: true } }),
      prisma.campus.findMany({
        where: { organizationId, code: { in: DEMO_CAMPUS_CODES } },
        select: { id: true, code: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.user.findMany({
        where: { organizationId, email: { in: DEMO_USERS.map((u) => demoEmail(u.email)) } },
        select: { id: true, email: true },
      }),
      prisma.schoolSettings.findUnique({
        where: { organizationId },
        select: { workingDays: true, employeeNumberPrefix: true },
      }),
      prisma.user.findFirst({
        where: { organizationId, email: demoEmail('hr.manager') },
        select: { id: true },
      }),
    ]);
  if (!hrUser || campuses.length === 0) return null;
  const comp = Object.fromEntries(components.map((c) => [c.code, c.id]));
  const desig = Object.fromEntries(designations.map((d) => [d.code, d]));
  const dept = Object.fromEntries(departments.map((d) => [d.code, d.id]));
  const campus = Object.fromEntries(campuses.map((c) => [c.code, c.id]));
  const userId = Object.fromEntries(users.map((u) => [u.email, u.id]));
  const prefix = settings?.employeeNumberPrefix ?? 'EMP';

  const people: {
    firstName: string;
    lastName: string;
    gender: 'MALE' | 'FEMALE';
    campusId: string;
    designation: string | null;
    departmentId: string | null;
    basic: number;
    userId: string | null;
  }[] = [];
  for (const u of DEMO_USERS) {
    if (u.role === 'student') continue;
    const job = ROLE_JOB[u.role] ?? { designation: null, basic: 60000 };
    const d = job.designation ? desig[job.designation] : undefined;
    people.push({
      firstName: u.firstName,
      lastName: u.lastName,
      gender: [
        'Nadia',
        'Hina',
        'Zainab',
        'Rabia',
        'Sara',
        'Ayesha',
        'Fatima',
        'Mariam',
        'Sana',
      ].includes(u.firstName)
        ? 'FEMALE'
        : 'MALE',
      campusId: (u.campus && campus[u.campus]) || campuses[0]!.id,
      designation: job.designation,
      departmentId:
        d?.departmentId ??
        (job.designation === 'TCH' || job.designation === 'STCH'
          ? (dept.MATH ?? null)
          : (dept.ADMIN ?? null)),
      basic: job.basic,
      userId: userId[demoEmail(u.email)] ?? null,
    });
  }
  campuses.forEach((c, ci) => {
    for (let i = 0; i < 8; i++) {
      const k = (i + ci * 3) % 8;
      people.push({
        firstName: EXTRA_FIRST[k]!,
        lastName: EXTRA_LAST[(k + ci) % 8]!,
        gender: k % 2 === 0 ? 'FEMALE' : 'MALE',
        campusId: c.id,
        designation: i === 0 ? 'HOD' : i < 3 ? 'STCH' : 'TCH',
        departmentId: dept[TEACHING_DEPTS[i % TEACHING_DEPTS.length]!] ?? null,
        basic: 60000 + i * 3500 + ci * 1000,
        userId: null,
      });
    }
  });

  const year = Number(today.slice(0, 4));
  let n = 0;
  for (const p of people) {
    n++;
    const joinDate = `${year - 1 - (n % 6)}-${String(((n * 5) % 12) + 1).padStart(2, '0')}-01`;
    await prisma.$transaction(async (tx) => {
      const employeeNumber = await nextSequenceNumber(
        tx,
        organizationId,
        prefix,
        Number(joinDate.slice(0, 4)),
      );
      const e = await tx.employee.create({
        data: {
          organizationId,
          campusId: p.campusId,
          employeeNumber,
          userId: p.userId,
          firstName: p.firstName,
          lastName: p.lastName,
          gender: p.gender,
          departmentId: p.departmentId,
          designationId: p.designation ? (desig[p.designation]?.id ?? null) : null,
          employmentType: n % 9 === 0 ? 'CONTRACT' : 'PERMANENT',
          joinDate: new Date(`${joinDate}T00:00:00Z`),
          qualification:
            p.designation === 'TCH' || p.designation === 'STCH' || p.designation === 'HOD'
              ? 'M.A. / M.Sc., B.Ed.'
              : null,
        },
      });
      const basic = p.basic;
      const items = [
        { componentId: comp.HRA!, amount: round100(basic * 0.4) },
        { componentId: comp.CONV!, amount: 5000 },
        { componentId: comp.MED!, amount: 3000 },
        { componentId: comp.PF!, amount: round100(basic * 0.05) },
        ...(basic > 100000
          ? [{ componentId: comp.TAX!, amount: round100(basic * 0.08) }]
          : basic > 70000
            ? [{ componentId: comp.TAX!, amount: round100(basic * 0.025) }]
            : []),
      ];
      await tx.employeeSalary.create({
        data: {
          organizationId,
          employeeId: e.id,
          effectiveFrom: new Date(`${joinDate}T00:00:00Z`),
          basicSalary: basic,
          paymentMethod: 'BANK_TRANSFER',
          bankName: 'Demo Bank',
          accountTitle: `${p.firstName} ${p.lastName}`,
          accountNumber: `DEMO-0000-${String(1000 + n)}`,
          createdById: hrUser.id,
          items: { create: items },
        },
      });
    });
  }

  // Three weeks of staff attendance at the main campus (working days before today, holidays excluded).
  const main = campuses[0]!.id;
  const workingDays = (settings?.workingDays ?? ['MON', 'TUE', 'WED', 'THU', 'FRI']) as Weekday[];
  const from = addDaysIso(today, -30);
  const holidays = await prisma.holiday.findMany({
    where: {
      organizationId,
      isActive: true,
      OR: [{ campusId: null }, { campusId: main }],
      endDate: { gte: new Date(`${from}T00:00:00Z`) },
    },
    select: { startDate: true, endDate: true },
  });
  const days = workingDates(
    { startDate: from, endDate: addDaysIso(today, -1) },
    workingDays,
    holidays.map((h) => ({
      startDate: h.startDate.toISOString().slice(0, 10),
      endDate: h.endDate.toISOString().slice(0, 10),
    })),
  ).slice(-15);
  const staff = await prisma.employee.findMany({
    where: { organizationId, campusId: main },
    select: { id: true },
    orderBy: { employeeNumber: 'asc' },
  });
  const rows = days.flatMap((date, di) =>
    staff.map((s, si) => {
      const k = (di * 7 + si * 3) % 41;
      const status: 'ABSENT' | 'HALF_DAY' | 'LATE' | 'PRESENT' =
        k === 0 ? 'ABSENT' : k === 5 ? 'HALF_DAY' : k % 9 === 2 ? 'LATE' : 'PRESENT';
      return {
        organizationId,
        campusId: main,
        employeeId: s.id,
        date: new Date(`${date}T00:00:00Z`),
        status,
        checkIn: status === 'ABSENT' ? null : status === 'LATE' ? '08:35' : '07:55',
        checkOut: status === 'ABSENT' ? null : status === 'HALF_DAY' ? '11:00' : '14:30',
        markedById: hrUser.id,
      };
    }),
  );
  await prisma.staffAttendance.createMany({ data: rows, skipDuplicates: true });

  // A pending request from the demo teacher for next week, for the approval flow.
  const teacher = await prisma.employee.findFirst({
    where: { organizationId, user: { email: demoEmail('teacher') } },
    select: { id: true, campusId: true },
  });
  const casual = await prisma.leaveType.findFirst({
    where: { organizationId, code: 'CL' },
    select: { id: true },
  });
  const teacherUser = userId[demoEmail('teacher')];
  const next = workingDates(
    { startDate: addDaysIso(today, 7), endDate: addDaysIso(today, 20) },
    workingDays,
    [],
  ).filter((d) => d.slice(0, 4) === addDaysIso(today, 7).slice(0, 4));
  if (teacher && casual && teacherUser && next.length >= 2) {
    await prisma.leaveRequest.create({
      data: {
        organizationId,
        campusId: teacher.campusId,
        employeeId: teacher.id,
        leaveTypeId: casual.id,
        startDate: new Date(`${next[0]}T00:00:00Z`),
        endDate: new Date(`${next[1]}T00:00:00Z`),
        days: 2,
        reason: "Sister's wedding",
        requestedById: teacherUser,
      },
    });
  }
  return { employees: people.length, attendance: rows.length };
}
