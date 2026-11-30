import type { SystemRoleKey, Weekday } from '@school/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { hashPassword } from '../../modules/auth/crypto.js';
import { provisionOrganization } from '../../modules/organizations/provisioning.js';
import { toDateOnly } from '../../common/dates.js';

export const DEMO_ORG_SLUG = 'crescent';
export const DEMO_EMAIL_DOMAIN = 'crescent.demo';

interface CampusSeed {
  code: string;
  name: string;
  city: string;
  grades: number[];
  sections: string[];
}

const CAMPUSES: CampusSeed[] = [
  {
    code: 'MAIN',
    name: 'Crescent Main Campus',
    city: 'Lahore',
    grades: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    sections: ['A', 'B'],
  },
  {
    code: 'NORTH',
    name: 'Crescent North Campus',
    city: 'Islamabad',
    grades: [1, 2, 3, 4, 5, 6, 7, 8],
    sections: ['A', 'B'],
  },
  {
    code: 'RIVER',
    name: 'Crescent Riverside Campus',
    city: 'Karachi',
    grades: [1, 2, 3, 4, 5],
    sections: ['A'],
  },
];

const DEPARTMENTS = [
  { code: 'SCI', name: 'Sciences' },
  { code: 'MATH', name: 'Mathematics' },
  { code: 'LANG', name: 'Languages' },
  { code: 'HUM', name: 'Humanities' },
  { code: 'ARTS', name: 'Arts & Physical Education' },
  { code: 'ADMIN', name: 'Administration' },
  { code: 'FIN', name: 'Finance' },
  { code: 'HR', name: 'Human Resources' },
];

const SUBJECTS: {
  code: string;
  name: string;
  dept: string;
  type?: 'CORE' | 'ELECTIVE' | 'PRACTICAL' | 'EXTRA_CURRICULAR';
  color: string;
  lab?: boolean;
}[] = [
  { code: 'ENG', name: 'English', dept: 'LANG', color: '#4F46E5' },
  { code: 'URD', name: 'Urdu', dept: 'LANG', color: '#0EA5E9' },
  { code: 'MTH', name: 'Mathematics', dept: 'MATH', color: '#7C3AED' },
  { code: 'SCI', name: 'General Science', dept: 'SCI', color: '#14B8A6' },
  { code: 'PHY', name: 'Physics', dept: 'SCI', color: '#0D9488', lab: true },
  { code: 'CHM', name: 'Chemistry', dept: 'SCI', color: '#059669', lab: true },
  { code: 'BIO', name: 'Biology', dept: 'SCI', color: '#16A34A', lab: true },
  {
    code: 'CSC',
    name: 'Computer Science',
    dept: 'SCI',
    color: '#2563EB',
    type: 'ELECTIVE',
    lab: true,
  },
  { code: 'SST', name: 'Social Studies', dept: 'HUM', color: '#D97706' },
  { code: 'ISL', name: 'Islamiyat', dept: 'HUM', color: '#B45309' },
  { code: 'ART', name: 'Art & Design', dept: 'ARTS', color: '#DB2777', type: 'EXTRA_CURRICULAR' },
  {
    code: 'PE',
    name: 'Physical Education',
    dept: 'ARTS',
    color: '#DC2626',
    type: 'EXTRA_CURRICULAR',
  },
];

const DESIGNATIONS = [
  { code: 'PRIN', name: 'Principal', dept: 'ADMIN', teaching: false },
  { code: 'VPRIN', name: 'Vice Principal', dept: 'ADMIN', teaching: false },
  { code: 'HOD', name: 'Head of Department', dept: null, teaching: true },
  { code: 'STCH', name: 'Senior Teacher', dept: null, teaching: true },
  { code: 'TCH', name: 'Teacher', dept: null, teaching: true },
  { code: 'ACCT', name: 'Accountant', dept: 'FIN', teaching: false },
  { code: 'HRO', name: 'HR Officer', dept: 'HR', teaching: false },
  { code: 'RCPT', name: 'Receptionist', dept: 'ADMIN', teaching: false },
  { code: 'LIB', name: 'Librarian', dept: 'ADMIN', teaching: false },
  { code: 'DRV', name: 'Driver', dept: 'ADMIN', teaching: false },
];

const WORKING_DAYS: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI'];

const PERIODS: {
  name: string;
  kind: 'LESSON' | 'BREAK' | 'ASSEMBLY';
  start: string;
  end: string;
}[] = [
  { name: 'Assembly', kind: 'ASSEMBLY', start: '07:45', end: '08:00' },
  { name: 'Period 1', kind: 'LESSON', start: '08:00', end: '08:40' },
  { name: 'Period 2', kind: 'LESSON', start: '08:40', end: '09:20' },
  { name: 'Period 3', kind: 'LESSON', start: '09:20', end: '10:00' },
  { name: 'Period 4', kind: 'LESSON', start: '10:00', end: '10:40' },
  { name: 'Break', kind: 'BREAK', start: '10:40', end: '11:00' },
  { name: 'Period 5', kind: 'LESSON', start: '11:00', end: '11:40' },
  { name: 'Period 6', kind: 'LESSON', start: '11:40', end: '12:20' },
  { name: 'Period 7', kind: 'LESSON', start: '12:20', end: '13:00' },
  { name: 'Period 8', kind: 'LESSON', start: '13:00', end: '13:30' },
];

interface DemoUserSeed {
  email: string;
  firstName: string;
  lastName: string;
  role: Exclude<SystemRoleKey, 'super_admin'>;
  /** Campus code, or null for organization-wide. */
  campus: string | null;
}

/** One demo account per default role (campus-bound roles are attached to the Main campus). */
export const DEMO_USERS: DemoUserSeed[] = [
  {
    email: 'org.admin',
    firstName: 'Sara',
    lastName: 'Malik',
    role: 'organization_admin',
    campus: null,
  },
  {
    email: 'school.admin',
    firstName: 'Bilal',
    lastName: 'Ahmed',
    role: 'school_administrator',
    campus: null,
  },
  {
    email: 'campus.admin',
    firstName: 'Ayesha',
    lastName: 'Siddiqui',
    role: 'campus_administrator',
    campus: 'MAIN',
  },
  {
    email: 'north.admin',
    firstName: 'Usman',
    lastName: 'Tariq',
    role: 'campus_administrator',
    campus: 'NORTH',
  },
  {
    email: 'principal',
    firstName: 'Farah',
    lastName: 'Hussain',
    role: 'principal',
    campus: 'MAIN',
  },
  {
    email: 'vice.principal',
    firstName: 'Kamran',
    lastName: 'Javed',
    role: 'vice_principal',
    campus: 'MAIN',
  },
  {
    email: 'accountant',
    firstName: 'Nadia',
    lastName: 'Qureshi',
    role: 'accountant',
    campus: 'MAIN',
  },
  {
    email: 'finance.manager',
    firstName: 'Imran',
    lastName: 'Sheikh',
    role: 'finance_manager',
    campus: null,
  },
  { email: 'hr.manager', firstName: 'Hina', lastName: 'Raza', role: 'hr_manager', campus: null },
  { email: 'teacher', firstName: 'Omar', lastName: 'Farooq', role: 'teacher', campus: 'MAIN' },
  {
    email: 'class.teacher',
    firstName: 'Zainab',
    lastName: 'Ali',
    role: 'class_teacher',
    campus: 'MAIN',
  },
  {
    email: 'exam.controller',
    firstName: 'Tahir',
    lastName: 'Mehmood',
    role: 'examination_controller',
    campus: 'MAIN',
  },
  {
    email: 'admissions',
    firstName: 'Sana',
    lastName: 'Iqbal',
    role: 'admission_officer',
    campus: 'MAIN',
  },
  {
    email: 'reception',
    firstName: 'Adeel',
    lastName: 'Khan',
    role: 'receptionist',
    campus: 'MAIN',
  },
  { email: 'librarian', firstName: 'Rabia', lastName: 'Aslam', role: 'librarian', campus: 'MAIN' },
  {
    email: 'transport',
    firstName: 'Shahid',
    lastName: 'Butt',
    role: 'transport_manager',
    campus: 'MAIN',
  },
  {
    email: 'inventory',
    firstName: 'Mariam',
    lastName: 'Nawaz',
    role: 'inventory_manager',
    campus: 'MAIN',
  },
  { email: 'student', firstName: 'Ahmed', lastName: 'Khan', role: 'student', campus: 'MAIN' },
];

export function demoEmail(local: string): string {
  return `${local}@${DEMO_EMAIL_DOMAIN}`;
}

/**
 * Creates the "Crescent Educational Network" demo tenant. Idempotent: returns early if the
 * organization already exists. Never deletes data.
 */
export async function seedDemoOrganization(
  prisma: PrismaClient,
  password: string,
): Promise<{ created: boolean; organizationId: string }> {
  const existing = await prisma.organization.findUnique({
    where: { slug: DEMO_ORG_SLUG },
    select: { id: true },
  });
  if (existing) return { created: false, organizationId: existing.id };

  const passwordHash = await hashPassword(password);

  const organizationId = await prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: 'Crescent Educational Network',
          slug: DEMO_ORG_SLUG,
          legalName: 'Crescent Educational Network (Pvt) Ltd',
          registrationNumber: 'REG-2011-0042',
          email: `info@${DEMO_EMAIL_DOMAIN}`,
          phone: '+92 42 3500 0000',
          website: 'https://crescent.demo',
          address: {
            line1: '12 Canal View Road',
            city: 'Lahore',
            country: 'Pakistan',
            postalCode: '54000',
          },
          timezone: 'Asia/Karachi',
          currency: 'PKR',
          locale: 'en',
        },
        select: { id: true },
      });
      const roleIds = await provisionOrganization(tx, org.id);
      await tx.schoolSettings.update({
        where: { organizationId: org.id },
        data: {
          workingDays: WORKING_DAYS,
          admissionNumberPrefix: 'CEN',
          employeeNumberPrefix: 'CEN-E',
        },
      });

      // Academic years and terms
      const years = [
        { code: 'AY2526', name: '2025–26', start: '2025-04-01', end: '2026-03-31', current: false },
        { code: 'AY2627', name: '2026–27', start: '2026-04-01', end: '2027-03-31', current: true },
      ];
      for (const y of years) {
        const year = await tx.academicYear.create({
          data: {
            organizationId: org.id,
            code: y.code,
            name: y.name,
            startDate: toDateOnly(y.start),
            endDate: toDateOnly(y.end),
            isCurrent: y.current,
          },
          select: { id: true },
        });
        const startYear = Number(y.start.slice(0, 4));
        const terms = [
          { code: 'T1', name: 'Term 1', start: `${startYear}-04-01`, end: `${startYear}-08-31` },
          { code: 'T2', name: 'Term 2', start: `${startYear}-09-01`, end: `${startYear}-12-31` },
          {
            code: 'T3',
            name: 'Term 3',
            start: `${startYear + 1}-01-01`,
            end: `${startYear + 1}-03-31`,
          },
        ];
        await tx.academicSession.createMany({
          data: terms.map((t, i) => ({
            organizationId: org.id,
            academicYearId: year.id,
            code: t.code,
            name: t.name,
            startDate: toDateOnly(t.start),
            endDate: toDateOnly(t.end),
            sortOrder: i,
          })),
        });
      }

      // Departments, subjects, designations
      const deptIds: Record<string, string> = {};
      for (const d of DEPARTMENTS) {
        const dept = await tx.department.create({
          data: { organizationId: org.id, code: d.code, name: d.name },
          select: { id: true },
        });
        deptIds[d.code] = dept.id;
      }
      await tx.subject.createMany({
        data: SUBJECTS.map((s) => ({
          organizationId: org.id,
          code: s.code,
          name: s.name,
          departmentId: deptIds[s.dept] ?? null,
          type: s.type ?? 'CORE',
          color: s.color,
          requiresLab: s.lab ?? false,
        })),
      });
      await tx.designation.createMany({
        data: DESIGNATIONS.map((d) => ({
          organizationId: org.id,
          code: d.code,
          name: d.name,
          departmentId: d.dept ? (deptIds[d.dept] ?? null) : null,
          isTeaching: d.teaching,
        })),
      });

      // Grading scale
      await tx.gradingScale.create({
        data: {
          organizationId: org.id,
          name: 'Standard percentage scale',
          description: 'Default scale used for examinations and report cards.',
          passingPercent: 40,
          isDefault: true,
          bands: {
            createMany: {
              data: [
                {
                  grade: 'A+',
                  minPercent: 90,
                  maxPercent: 100,
                  gradePoint: 4.0,
                  remark: 'Outstanding',
                  sortOrder: 0,
                },
                {
                  grade: 'A',
                  minPercent: 80,
                  maxPercent: 89.99,
                  gradePoint: 3.7,
                  remark: 'Excellent',
                  sortOrder: 1,
                },
                {
                  grade: 'B',
                  minPercent: 70,
                  maxPercent: 79.99,
                  gradePoint: 3.0,
                  remark: 'Very good',
                  sortOrder: 2,
                },
                {
                  grade: 'C',
                  minPercent: 60,
                  maxPercent: 69.99,
                  gradePoint: 2.5,
                  remark: 'Good',
                  sortOrder: 3,
                },
                {
                  grade: 'D',
                  minPercent: 50,
                  maxPercent: 59.99,
                  gradePoint: 2.0,
                  remark: 'Satisfactory',
                  sortOrder: 4,
                },
                {
                  grade: 'E',
                  minPercent: 40,
                  maxPercent: 49.99,
                  gradePoint: 1.0,
                  remark: 'Needs improvement',
                  sortOrder: 5,
                },
                {
                  grade: 'F',
                  minPercent: 0,
                  maxPercent: 39.99,
                  gradePoint: 0,
                  remark: 'Not passed',
                  isPassing: false,
                  sortOrder: 6,
                },
              ],
            },
          },
        },
      });

      const classroomCategory = await tx.lookup.findFirstOrThrow({
        where: { organizationId: org.id, type: 'ROOM_CATEGORY', code: 'CLASSROOM' },
        select: { id: true },
      });
      const labCategory = await tx.lookup.findFirstOrThrow({
        where: { organizationId: org.id, type: 'ROOM_CATEGORY', code: 'SCIENCE_LAB' },
        select: { id: true },
      });
      const computerLabCategory = await tx.lookup.findFirstOrThrow({
        where: { organizationId: org.id, type: 'ROOM_CATEGORY', code: 'COMPUTER_LAB' },
        select: { id: true },
      });

      // Campuses with shifts, periods, rooms, classes and sections
      const campusIds: Record<string, string> = {};
      for (const c of CAMPUSES) {
        const campus = await tx.campus.create({
          data: {
            organizationId: org.id,
            code: c.code,
            name: c.name,
            email: `${c.code.toLowerCase()}@${DEMO_EMAIL_DOMAIN}`,
            phone: '+92 300 0000000',
            address: { city: c.city, country: 'Pakistan' },
            capacity: c.grades.length * c.sections.length * 40,
          },
          select: { id: true },
        });
        campusIds[c.code] = campus.id;

        const shift = await tx.shift.create({
          data: {
            organizationId: org.id,
            campusId: campus.id,
            code: 'AM',
            name: 'Morning',
            startTime: '07:45',
            endTime: '13:30',
            workingDays: WORKING_DAYS,
          },
          select: { id: true },
        });
        await tx.periodDefinition.createMany({
          data: PERIODS.map((p, i) => ({
            organizationId: org.id,
            campusId: campus.id,
            shiftId: shift.id,
            name: p.name,
            kind: p.kind,
            startTime: p.start,
            endTime: p.end,
            sortOrder: i,
          })),
        });

        const roomCount = c.grades.length * c.sections.length;
        const roomIds: string[] = [];
        for (let i = 1; i <= roomCount; i++) {
          const room = await tx.room.create({
            data: {
              organizationId: org.id,
              campusId: campus.id,
              code: `R${String(100 + i)}`,
              name: `Room ${100 + i}`,
              categoryId: classroomCategory.id,
              capacity: 40,
              building: 'Academic Block',
              floor: String(Math.ceil(i / 8) - 1),
            },
            select: { id: true },
          });
          roomIds.push(room.id);
        }
        await tx.room.createMany({
          data: [
            {
              organizationId: org.id,
              campusId: campus.id,
              code: 'LAB-SCI',
              name: 'Science Laboratory',
              categoryId: labCategory.id,
              capacity: 30,
              isLab: true,
              building: 'Science Block',
            },
            {
              organizationId: org.id,
              campusId: campus.id,
              code: 'LAB-CS',
              name: 'Computer Laboratory',
              categoryId: computerLabCategory.id,
              capacity: 30,
              isLab: true,
              building: 'Science Block',
            },
          ],
        });

        let roomIndex = 0;
        for (const grade of c.grades) {
          const schoolClass = await tx.schoolClass.create({
            data: {
              organizationId: org.id,
              campusId: campus.id,
              code: `G${grade}`,
              name: `Grade ${grade}`,
              gradeLevel: grade,
              sortOrder: grade,
            },
            select: { id: true },
          });
          for (const s of c.sections) {
            await tx.section.create({
              data: {
                organizationId: org.id,
                campusId: campus.id,
                classId: schoolClass.id,
                code: s,
                name: s,
                capacity: 40,
                roomId: roomIds[roomIndex++] ?? null,
                shiftId: shift.id,
              },
            });
          }
        }
      }

      // Holidays (organization-wide and campus-specific)
      await tx.holiday.createMany({
        data: [
          {
            organizationId: org.id,
            name: 'Pakistan Day',
            type: 'PUBLIC',
            startDate: toDateOnly('2027-03-23'),
            endDate: toDateOnly('2027-03-23'),
          },
          {
            organizationId: org.id,
            name: 'Independence Day',
            type: 'PUBLIC',
            startDate: toDateOnly('2026-08-14'),
            endDate: toDateOnly('2026-08-14'),
          },
          {
            organizationId: org.id,
            name: 'Summer Vacation',
            type: 'VACATION',
            startDate: toDateOnly('2026-06-01'),
            endDate: toDateOnly('2026-07-31'),
          },
          {
            organizationId: org.id,
            name: 'Winter Break',
            type: 'VACATION',
            startDate: toDateOnly('2026-12-22'),
            endDate: toDateOnly('2027-01-02'),
          },
          {
            organizationId: org.id,
            campusId: campusIds['RIVER'] ?? null,
            name: 'Riverside Founders Day',
            type: 'SCHOOL',
            startDate: toDateOnly('2026-10-15'),
            endDate: toDateOnly('2026-10-15'),
          },
        ],
      });

      // Demo users, one per default role
      for (const u of DEMO_USERS) {
        const user = await tx.user.create({
          data: {
            organizationId: org.id,
            email: demoEmail(u.email),
            firstName: u.firstName,
            lastName: u.lastName,
            status: 'ACTIVE',
            passwordHash,
            passwordChangedAt: new Date(),
            defaultCampusId: u.campus ? (campusIds[u.campus] ?? null) : null,
          },
          select: { id: true },
        });
        await tx.userRole.create({
          data: {
            userId: user.id,
            roleId: roleIds[u.role],
            organizationId: org.id,
            campusId: u.campus ? (campusIds[u.campus] ?? null) : null,
          },
        });
      }

      // Campus leadership links
      const principal = await tx.user.findUniqueOrThrow({
        where: { email: demoEmail('principal') },
        select: { id: true },
      });
      const campusAdmin = await tx.user.findUniqueOrThrow({
        where: { email: demoEmail('campus.admin') },
        select: { id: true },
      });
      await tx.campus.update({
        where: { id: campusIds['MAIN']! },
        data: { principalUserId: principal.id, administratorUserId: campusAdmin.id },
      });

      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          action: 'CREATE',
          module: 'platform',
          entityType: 'Organization',
          entityId: org.id,
          actorName: 'System seed',
          summary: 'Demo organization created by seed',
        },
      });

      return org.id;
    },
    { timeout: 120_000 },
  );

  return { created: true, organizationId };
}
