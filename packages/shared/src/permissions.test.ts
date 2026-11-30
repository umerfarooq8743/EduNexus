import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  PLATFORM_PERMISSION_KEYS,
  SENSITIVE_PERMISSION_KEYS,
  describePermission,
  isPermissionKey,
  parsePermissionKey,
} from './permissions.js';
import { SYSTEM_ROLE_KEYS, SYSTEM_ROLE_TEMPLATES, getSystemRoleTemplate } from './roles.js';

describe('permission catalog', () => {
  it('has unique module keys and only known actions', () => {
    const keys = PERMISSION_MODULES.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const m of PERMISSION_MODULES) {
      expect(m.actions.length).toBeGreaterThan(0);
      for (const a of m.actions) expect(PERMISSION_ACTIONS).toContain(a);
      expect(new Set(m.actions).size).toBe(m.actions.length);
    }
  });

  it('derives keys as module:action', () => {
    expect(ALL_PERMISSION_KEYS).toContain('students:view');
    expect(ALL_PERMISSION_KEYS).not.toContain('students:approve');
    expect(new Set(ALL_PERMISSION_KEYS).size).toBe(ALL_PERMISSION_KEYS.length);
  });

  it('validates keys', () => {
    expect(isPermissionKey('students:view')).toBe(true);
    expect(isPermissionKey('students:fly')).toBe(false);
    expect(isPermissionKey('students')).toBe(false);
    expect(isPermissionKey('')).toBe(false);
  });

  it('parses and describes keys', () => {
    expect(parsePermissionKey('payroll:approve')).toEqual({ module: 'payroll', action: 'approve' });
    expect(describePermission('payroll:approve')).toBe('Approve Payroll');
  });

  it('classifies platform and sensitive permissions', () => {
    expect(PLATFORM_PERMISSION_KEYS.every((k) => k.startsWith('platform:'))).toBe(true);
    expect(PLATFORM_PERMISSION_KEYS).toContain('platform:create');
    expect(SENSITIVE_PERMISSION_KEYS).toContain('student_medical:view');
    expect(SENSITIVE_PERMISSION_KEYS).toContain('payroll:view');
    expect(SENSITIVE_PERMISSION_KEYS).not.toContain('students:view');
  });
});

describe('system role templates', () => {
  it('defines every system role exactly once', () => {
    expect(SYSTEM_ROLE_TEMPLATES.map((r) => r.key).sort()).toEqual([...SYSTEM_ROLE_KEYS].sort());
  });

  it('only references valid permission keys without duplicates', () => {
    for (const role of SYSTEM_ROLE_TEMPLATES) {
      for (const p of role.permissions) expect(isPermissionKey(p)).toBe(true);
      expect(new Set(role.permissions).size).toBe(role.permissions.length);
    }
  });

  it('reserves platform permissions for the super admin', () => {
    for (const role of SYSTEM_ROLE_TEMPLATES) {
      const hasPlatform = role.permissions.some((p) => p.startsWith('platform:'));
      expect(hasPlatform).toBe(role.key === 'super_admin');
    }
  });

  it('grants super admin everything and org admin everything except platform', () => {
    expect(getSystemRoleTemplate('super_admin').permissions.length).toBe(
      ALL_PERMISSION_KEYS.length,
    );
    expect(getSystemRoleTemplate('organization_admin').permissions.length).toBe(
      ALL_PERMISSION_KEYS.length - PLATFORM_PERMISSION_KEYS.length,
    );
  });

  it('keeps least privilege for operational roles', () => {
    const teacher = getSystemRoleTemplate('teacher').permissions;
    expect(teacher).toContain('student_attendance:create');
    expect(teacher).not.toContain('payroll:view');
    expect(teacher).not.toContain('student_medical:view');
    expect(teacher).not.toContain('roles:manage');

    const student = getSystemRoleTemplate('student').permissions;
    expect(student.every((p) => p.endsWith(':view') || p.endsWith(':download'))).toBe(true);

    const accountant = getSystemRoleTemplate('accountant').permissions;
    expect(accountant).not.toContain('fee_concessions:approve');
    expect(getSystemRoleTemplate('finance_manager').permissions).toContain(
      'fee_concessions:approve',
    );
  });

  it('extends teacher permissions for class teachers', () => {
    const teacher = new Set(getSystemRoleTemplate('teacher').permissions);
    const classTeacher = new Set(getSystemRoleTemplate('class_teacher').permissions);
    for (const p of teacher) expect(classTeacher.has(p)).toBe(true);
    expect(classTeacher.has('student_attendance:edit')).toBe(true);
  });

  it('lets campus administrators assign every campus teaching and front-office role', () => {
    const admin = new Set(getSystemRoleTemplate('campus_administrator').permissions);
    for (const key of [
      'teacher',
      'class_teacher',
      'admission_officer',
      'receptionist',
      'student',
    ] as const) {
      const missing = getSystemRoleTemplate(key).permissions.filter((p) => !admin.has(p));
      expect(missing, `campus_administrator lacks ${key} permissions`).toEqual([]);
    }
  });

  it('throws for unknown roles', () => {
    // @ts-expect-error — deliberately invalid key
    expect(() => getSystemRoleTemplate('janitor')).toThrow(/Unknown system role/);
  });
});
