import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_KEYS, type PermissionKey } from '@school/shared';
import { AccessContext, type Grant } from './access-context.js';

const ORG = 'org-1';
const A = 'campus-a';
const B = 'campus-b';
const C = 'campus-c';

const grant = (campusId: string | null, ...permissions: PermissionKey[]): Grant => ({
  roleId: `role-${campusId ?? 'org'}`,
  roleName: 'Role',
  campusId,
  permissions: new Set(permissions),
  dataScope: 'CAMPUS',
});

const ctx = (
  grants: Grant[],
  opts: Partial<{
    isPlatformAdmin: boolean;
    organizationId: string | null;
    campuses: string[];
  }> = {},
) =>
  new AccessContext({
    userId: 'user-1',
    organizationId: opts.organizationId === undefined ? ORG : opts.organizationId,
    isPlatformAdmin: opts.isPlatformAdmin ?? false,
    grants,
    organizationCampusIds: opts.campuses ?? [A, B, C],
  });

describe('AccessContext', () => {
  describe('deny by default', () => {
    it('denies everything without grants', () => {
      const access = ctx([]);
      expect(access.hasAny('students:view')).toBe(false);
      expect(access.hasOrganizationWide('students:view')).toBe(false);
      expect(access.campusesWith('students:view')).toEqual([]);
      expect(access.resolveScope('students:view', undefined)).toBeNull();
      expect(access.effectivePermissions()).toEqual([]);
      expect(access.accessibleCampusIds()).toEqual([]);
    });

    it('does not leak one permission into another', () => {
      const access = ctx([grant(null, 'students:view')]);
      expect(access.hasAny('students:edit')).toBe(false);
      expect(access.resolveScope('students:edit', undefined)).toBeNull();
    });
  });

  describe('organization-wide grants', () => {
    const access = ctx([grant(null, 'students:view')]);

    it('applies to every campus', () => {
      expect(access.hasOrganizationWide('students:view')).toBe(true);
      expect(access.campusesWith('students:view')).toEqual([A, B, C]);
      expect(access.hasAtCampus('students:view', B)).toBe(true);
    });

    it('resolves the all-campus scope and a single-campus scope', () => {
      expect(access.resolveScope('students:view', undefined)).toEqual({
        organizationId: ORG,
        campusIds: [A, B, C],
        organizationWide: true,
      });
      expect(access.resolveScope('students:view', 'all')).toEqual({
        organizationId: ORG,
        campusIds: [A, B, C],
        organizationWide: true,
      });
      expect(access.resolveScope('students:view', B)).toEqual({
        organizationId: ORG,
        campusIds: [B],
        organizationWide: true,
      });
    });

    it('rejects a campus outside the organization', () => {
      expect(access.hasAtCampus('students:view', 'foreign')).toBe(false);
      expect(access.resolveScope('students:view', 'foreign')).toBeNull();
    });
  });

  describe('campus-bound grants', () => {
    const access = ctx([grant(A, 'students:view', 'students:edit'), grant(B, 'students:view')]);

    it('applies only to the bound campuses', () => {
      expect(access.hasOrganizationWide('students:view')).toBe(false);
      expect(access.campusesWith('students:view').sort()).toEqual([A, B]);
      expect(access.campusesWith('students:edit')).toEqual([A]);
      expect(access.hasAtCampus('students:edit', B)).toBe(false);
      expect(access.hasAtCampus('students:view', C)).toBe(false);
    });

    it('narrows the all-campus view to the permitted campuses', () => {
      expect(access.resolveScope('students:view', 'all')).toEqual({
        organizationId: ORG,
        campusIds: [A, B],
        organizationWide: false,
      });
      expect(access.resolveScope('students:edit', undefined)?.campusIds).toEqual([A]);
    });

    it('denies a selected campus where the permission is not held', () => {
      expect(access.resolveScope('students:edit', B)).toBeNull();
      expect(access.resolveScope('students:view', C)).toBeNull();
    });

    it('reports accessible campuses and per-campus permissions', () => {
      expect(access.accessibleCampusIds().sort()).toEqual([A, B]);
      expect(access.permissionsByCampus()).toEqual({
        [A]: ['students:edit', 'students:view'],
        [B]: ['students:view'],
      });
    });

    it('drops grants bound to campuses outside the organization or inactive', () => {
      const tampered = ctx([grant('foreign-campus', 'students:view')]);
      expect(tampered.hasAny('students:view')).toBe(false);
      expect(tampered.accessibleCampusIds()).toEqual([]);
    });
  });

  describe('platform permissions', () => {
    it('are never granted to tenant users even if a role contains them', () => {
      const access = ctx([grant(null, 'platform:create', 'students:view')]);
      expect(access.hasOrganizationWide('platform:create')).toBe(false);
      expect(access.campusesWith('platform:create')).toEqual([]);
      expect(access.effectivePermissions()).toEqual(['students:view']);
    });

    it('platform admins hold everything', () => {
      const access = ctx([], { isPlatformAdmin: true });
      expect(access.hasOrganizationWide('platform:create')).toBe(true);
      expect(access.hasOrganizationWide('payroll:approve')).toBe(true);
      expect(access.effectivePermissions().length).toBe(ALL_PERMISSION_KEYS.length);
      expect(access.accessibleCampusIds()).toEqual([A, B, C]);
    });
  });

  it('denies tenant-scoped resolution without an organization context', () => {
    const access = ctx([], { isPlatformAdmin: true, organizationId: null, campuses: [] });
    expect(access.resolveScope('students:view', undefined)).toBeNull();
  });

  it('merges permissions from multiple roles without duplicates, sorted', () => {
    const access = ctx([
      grant(null, 'users:view', 'roles:view'),
      grant(A, 'users:view', 'campuses:view'),
    ]);
    expect(access.effectivePermissions()).toEqual(['campuses:view', 'roles:view', 'users:view']);
  });
});

describe('record-level data scope', () => {
  const scoped = (campusId: string | null, dataScope: Grant['dataScope'], ...permissions: PermissionKey[]): Grant => ({
    ...grant(campusId, ...permissions),
    dataScope,
  });

  it('limits teachers to assigned sections at their campus', () => {
    const access = ctx([scoped(A, 'ASSIGNED_SECTIONS', 'students:view')]);
    expect(access.resolveScope('students:view', undefined)).toEqual({
      organizationId: ORG,
      campusIds: [A],
      organizationWide: false,
      limits: { [A]: 'ASSIGNED_SECTIONS' },
    });
  });

  it('lets the broadest role win at a campus', () => {
    const access = ctx([
      scoped(A, 'OWN_RECORDS', 'students:view'),
      scoped(A, 'ASSIGNED_SECTIONS', 'students:view'),
      scoped(B, 'ASSIGNED_SECTIONS', 'students:view'),
      scoped(B, 'CAMPUS', 'students:view'),
    ]);
    expect(access.recordLimits('students:view', [A, B])).toEqual({ [A]: 'ASSIGNED_SECTIONS' });
  });

  it('applies organization-wide limited grants to every campus', () => {
    const access = ctx([scoped(null, 'OWN_RECORDS', 'student_attendance:view')]);
    expect(access.recordLimits('student_attendance:view', [A, C])).toEqual({ [A]: 'OWN_RECORDS', [C]: 'OWN_RECORDS' });
  });

  it('ignores limited grants that do not carry the permission', () => {
    const access = ctx([scoped(A, 'ASSIGNED_SECTIONS', 'marks:view'), grant(A, 'students:view')]);
    expect(access.recordLimits('students:view', [A])).toEqual({});
    expect(access.resolveScope('students:view', A)?.limits).toBeUndefined();
  });

  it('never limits platform administrators', () => {
    const access = ctx([scoped(A, 'OWN_RECORDS', 'students:view')], { isPlatformAdmin: true });
    expect(access.recordLimits('students:view', [A, B])).toEqual({});
  });
});
