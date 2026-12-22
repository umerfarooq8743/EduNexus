/**
 * Seed entry point.
 *
 *   node dist/database/seed/run.js dev    # catalog + super admin + demo organization
 *   node dist/database/seed/run.js demo   # same as dev; includes students, attendance and admissions
 *
 * Seeding is additive and idempotent; it never deletes data and refuses to run in production.
 */
import { existsSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { hashPassword } from '../../modules/auth/crypto.js';
import {
  ensurePlatformRole,
  syncPermissionCatalog,
  syncSystemRolePermissions,
} from '../../modules/organizations/provisioning.js';
import { DEMO_USERS, demoEmail, seedDemoOrganization } from './demo-organization.js';
import { seedDemoFees } from './demo-fees.js';
import { seedDemoHr } from './demo-hr.js';
import { seedDemoLibrary } from './demo-library.js';
import { seedDemoTimetable } from './demo-timetable.js';
import { seedDemoWorkflows } from './demo-workflows.js';
import { linkDemoStudentAccount, seedDemoStudents } from './demo-students.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const mode = process.argv[2] ?? 'dev';
if (!['dev', 'demo'].includes(mode)) {
  console.error(`Unknown seed mode "${mode}". Use "dev" or "demo".`);
  process.exit(1);
}
if (process.env['NODE_ENV'] === 'production') {
  console.error('Refusing to run demo seeding with NODE_ENV=production.');
  process.exit(1);
}
const url = process.env['DATABASE_URL'];
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const password = process.env['SEED_DEMO_PASSWORD'] ?? 'Demo-Password-2026';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

try {
  await syncPermissionCatalog(prisma);
  const platformRoleId = await ensurePlatformRole(prisma);
  await syncSystemRolePermissions(prisma);

  const superAdminEmail = 'superadmin@platform.demo';
  const superAdmin = await prisma.user.findUnique({
    where: { email: superAdminEmail },
    select: { id: true },
  });
  if (!superAdmin) {
    const user = await prisma.user.create({
      data: {
        email: superAdminEmail,
        firstName: 'Platform',
        lastName: 'Administrator',
        isPlatformAdmin: true,
        status: 'ACTIVE',
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
      },
      select: { id: true },
    });
    await prisma.userRole.create({
      data: { userId: user.id, roleId: platformRoleId, organizationId: null, campusId: null },
    });
  }

  const { created, organizationId } = await seedDemoOrganization(prisma, password);
  const studentSeed = await seedDemoStudents(prisma, organizationId);
  if (studentSeed.created) console.info(`Seeded ${studentSeed.students} demo students with attendance history.`);
  const linked = await linkDemoStudentAccount(prisma, organizationId);
  if (linked) console.info(`Linked ${demoEmail('student')} to the student ${linked}.`);
  const fees = await seedDemoFees(prisma, organizationId);
  if (fees.structures) console.info(`Seeded ${fees.heads} fee heads and ${fees.structures} fee structures.`);
  const hr = await seedDemoHr(prisma, organizationId, new Date().toISOString().slice(0, 10));
  if (hr) console.info(`Seeded ${hr.employees} employees with salaries and ${hr.attendance} staff attendance records.`);
  const library = await seedDemoLibrary(prisma, organizationId);
  if (library.books) console.info(`Seeded ${library.books} library books.`);
  const tt = await seedDemoTimetable(prisma, organizationId);
  if (tt.labsAdded) console.info(`Added ${tt.labsAdded} laboratory room(s) for timetabling.`);
  const wf = await seedDemoWorkflows(prisma, organizationId);
  if (wf.created) console.info('Added the “Purchase request” approval workflow.');

  console.info(
    `Seed (${mode}) complete. Demo organization ${created ? 'created' : 'already present'}.`,
  );
  console.info('Demo accounts (password from SEED_DEMO_PASSWORD):');
  console.info(`  ${superAdminEmail.padEnd(36)} Super Admin (platform)`);
  for (const u of DEMO_USERS) {
    console.info(
      `  ${demoEmail(u.email).padEnd(36)} ${u.role}${u.campus ? ` @ ${u.campus}` : ' (all campuses)'}`,
    );
  }
} finally {
  await prisma.$disconnect();
}
