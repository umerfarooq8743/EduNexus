import {
  ALL_PERMISSION_KEYS,
  describePermission,
  parsePermissionKey,
  SYSTEM_ROLE_TEMPLATES,
  type LookupType,
  type SystemRoleKey,
} from '@school/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { Tx } from '../../database/prisma.service.js';

/** Default, editable lookup values created for every new organization. */
export const DEFAULT_LOOKUPS: Record<LookupType, { code: string; label: string }[]> = {
  EMPLOYEE_TYPE: [
    { code: 'PERMANENT', label: 'Permanent' },
    { code: 'CONTRACT', label: 'Contract' },
    { code: 'PART_TIME', label: 'Part-time' },
    { code: 'VISITING', label: 'Visiting' },
  ],
  EXAM_TYPE: [
    { code: 'ANNUAL', label: 'Annual examination' },
    { code: 'MIDTERM', label: 'Midterm examination' },
    { code: 'MONTHLY', label: 'Monthly test' },
    { code: 'WEEKLY', label: 'Weekly test' },
    { code: 'CLASS_TEST', label: 'Class test' },
    { code: 'PRACTICAL', label: 'Practical examination' },
    { code: 'ORAL', label: 'Oral examination' },
  ],
  DOCUMENT_CATEGORY: [
    { code: 'BIRTH_CERT', label: 'Birth certificate' },
    { code: 'ID_DOC', label: 'Identity document' },
    { code: 'PREV_RESULT', label: 'Previous result' },
    { code: 'LEAVING_CERT', label: 'School leaving certificate' },
    { code: 'PHOTO', label: 'Photograph' },
    { code: 'MEDICAL', label: 'Medical record' },
    { code: 'CONTRACT', label: 'Employment contract' },
  ],
  ADMISSION_CATEGORY: [
    { code: 'REGULAR', label: 'Regular' },
    { code: 'SIBLING', label: 'Sibling' },
    { code: 'STAFF_CHILD', label: 'Staff child' },
    { code: 'SCHOLARSHIP', label: 'Scholarship' },
  ],
  ROOM_CATEGORY: [
    { code: 'CLASSROOM', label: 'Classroom' },
    { code: 'SCIENCE_LAB', label: 'Science laboratory' },
    { code: 'COMPUTER_LAB', label: 'Computer laboratory' },
    { code: 'LIBRARY', label: 'Library' },
    { code: 'HALL', label: 'Hall' },
  ],
  FEE_CATEGORY: [
    { code: 'ADMISSION', label: 'Admission fee' },
    { code: 'TUITION', label: 'Tuition fee' },
    { code: 'ANNUAL', label: 'Annual fee' },
    { code: 'EXAM', label: 'Examination fee' },
    { code: 'TRANSPORT', label: 'Transport fee' },
    { code: 'LIBRARY', label: 'Library fee' },
    { code: 'LAB', label: 'Laboratory fee' },
    { code: 'ACTIVITY', label: 'Activity fee' },
  ],
  PAYMENT_METHOD: [
    { code: 'CASH', label: 'Cash' },
    { code: 'BANK_TRANSFER', label: 'Bank transfer' },
    { code: 'CHEQUE', label: 'Cheque' },
    { code: 'ONLINE', label: 'Online payment' },
  ],
  ATTENDANCE_TYPE: [
    { code: 'DAILY', label: 'Daily attendance' },
    { code: 'PERIOD', label: 'Period-wise attendance' },
  ],
};

/** Upsert the permission catalog into the `permissions` table (FK target for role permissions). */
export async function syncPermissionCatalog(db: PrismaClient | Tx): Promise<void> {
  for (const key of ALL_PERMISSION_KEYS) {
    const { module, action } = parsePermissionKey(key);
    await db.permission.upsert({
      where: { key },
      create: { key, module, action, description: describePermission(key) },
      update: { module, action, description: describePermission(key) },
    });
  }
}

/**
 * System roles are managed: their permissions always match the templates in @school/shared.
 * Tenants customise access by cloning a system role into a custom role.
 */
export async function syncSystemRolePermissions(db: PrismaClient | Tx): Promise<void> {
  const roles = await db.role.findMany({
    where: { isSystem: true, systemKey: { not: null }, deletedAt: null },
    select: {
      id: true,
      systemKey: true,
      dataScope: true,
      permissions: { select: { permissionKey: true } },
    },
  });
  for (const role of roles) {
    const template = SYSTEM_ROLE_TEMPLATES.find((t) => t.key === role.systemKey);
    if (!template) continue;
    if (role.dataScope !== template.dataScope) {
      await db.role.update({ where: { id: role.id }, data: { dataScope: template.dataScope } });
    }
    const desired = new Set<string>(template.permissions);
    const current = new Set(role.permissions.map((p) => p.permissionKey));
    const toAdd = [...desired].filter((k) => !current.has(k));
    const toRemove = [...current].filter((k) => !desired.has(k));
    if (toRemove.length) {
      await db.rolePermission.deleteMany({
        where: { roleId: role.id, permissionKey: { in: toRemove } },
      });
    }
    if (toAdd.length) {
      await db.rolePermission.createMany({
        data: toAdd.map((permissionKey) => ({ roleId: role.id, permissionKey })),
        skipDuplicates: true,
      });
    }
  }
}

/** Create the platform-level Super Admin role if missing. */
export async function ensurePlatformRole(db: PrismaClient | Tx): Promise<string> {
  const template = SYSTEM_ROLE_TEMPLATES.find((t) => t.key === 'super_admin')!;
  const existing = await db.role.findFirst({
    where: { organizationId: null, systemKey: 'super_admin' },
    select: { id: true },
  });
  if (existing) return existing.id;
  const role = await db.role.create({
    data: {
      organizationId: null,
      systemKey: template.key,
      name: template.name,
      description: template.description,
      isSystem: true,
      defaultScope: template.defaultScope,
      permissions: {
        createMany: { data: template.permissions.map((permissionKey) => ({ permissionKey })) },
      },
    },
    select: { id: true },
  });
  return role.id;
}

/**
 * Create everything a new organization needs to be usable: settings, managed system roles
 * and default lookups. Returns the created role ids keyed by system role key.
 */
export async function provisionOrganization(
  tx: Tx,
  organizationId: string,
): Promise<Record<Exclude<SystemRoleKey, 'super_admin'>, string>> {
  await tx.schoolSettings.create({ data: { organizationId } });

  const roleIds = {} as Record<Exclude<SystemRoleKey, 'super_admin'>, string>;
  for (const template of SYSTEM_ROLE_TEMPLATES) {
    if (template.key === 'super_admin') continue;
    const role = await tx.role.create({
      data: {
        organizationId,
        systemKey: template.key,
        name: template.name,
        description: template.description,
        isSystem: true,
        defaultScope: template.defaultScope,
        dataScope: template.dataScope,
        permissions: {
          createMany: { data: template.permissions.map((permissionKey) => ({ permissionKey })) },
        },
      },
      select: { id: true },
    });
    roleIds[template.key] = role.id;
  }

  await tx.lookup.createMany({
    data: Object.entries(DEFAULT_LOOKUPS).flatMap(([type, values]) =>
      values.map((v, i) => ({
        organizationId,
        type: type as LookupType,
        code: v.code,
        label: v.label,
        sortOrder: i,
        isSystem: true,
      })),
    ),
  });

  return roleIds;
}
