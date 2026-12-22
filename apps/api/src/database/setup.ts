/**
 * Production setup, safe to run on every deployment after the migrations:
 *
 *   ADMIN_EMAIL=you@school.edu APP_URL=https://erp.school.edu node dist/database/setup.js
 *
 * It brings permissions and system roles up to date. While no platform administrator has an active account, it also
 * creates one for ADMIN_EMAIL and prints a link for choosing the password. No password is ever set or printed here.
 */
import { existsSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { emailSchema } from '@school/validation';
import { PrismaClient } from '../generated/prisma/client.js';
import { generateToken, hashToken } from '../modules/auth/crypto.js';
import { ensurePlatformRole, syncPermissionCatalog, syncSystemRolePermissions } from '../modules/organizations/provisioning.js';

const LINK_HOURS = 24;

export async function setup(prisma: PrismaClient, adminEmail: string | undefined, appUrl: string): Promise<{ link: string | null; message: string }> {
  await syncPermissionCatalog(prisma);
  const roleId = await ensurePlatformRole(prisma);
  await syncSystemRolePermissions(prisma);
  if (await prisma.user.count({ where: { isPlatformAdmin: true, status: 'ACTIVE', deletedAt: null } })) return { link: null, message: 'Permissions and roles are up to date.' };
  if (!adminEmail) return { link: null, message: 'There is no administrator yet. Run this again with ADMIN_EMAIL to create one.' };

  const email = emailSchema.parse(adminEmail);
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, isPlatformAdmin: true, status: true } });
  if (existing && !(existing.isPlatformAdmin && existing.status === 'INVITED')) throw new Error(`${email} already belongs to another account. Use a different ADMIN_EMAIL.`);
  const token = generateToken();
  await prisma.$transaction(async (tx) => {
    const user =
      existing ??
      (await tx.user.create({
        data: { email, firstName: 'Platform', lastName: 'Administrator', isPlatformAdmin: true, status: 'INVITED', roles: { create: { roleId } } },
        select: { id: true },
      }));
    // Only the newest link works.
    await tx.userToken.updateMany({ where: { userId: user.id, type: 'INVITATION', usedAt: null }, data: { usedAt: new Date() } });
    await tx.userToken.create({ data: { userId: user.id, type: 'INVITATION', tokenHash: hashToken(token), expiresAt: new Date(Date.now() + LINK_HOURS * 3_600_000) } });
  });
  return { link: `${appUrl.replace(/\/$/, '')}/accept-invitation?token=${token}`, message: `Administrator ${email} created. Open this link within ${LINK_HOURS} hours to choose a password:` };
}

if (process.argv[1]?.endsWith('setup.js')) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is not set.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const { link, message } = await setup(prisma, process.env['ADMIN_EMAIL'], process.env['APP_URL'] ?? 'http://localhost:3000');
    console.info(message);
    if (link) console.info(`\n  ${link}\n`);
  } finally {
    await prisma.$disconnect();
  }
}
