import { describe, expect, it } from 'vitest';
import type { PermissionKey } from '@school/shared';
import { AccessContext, type Grant } from './access-context.js';
import {
  canManageUser,
  missingPermissionsForGrant,
  missingPermissionsForRoleDefinition,
} from './grant-policy.js';

const ORG = 'org-1';
const A = 'campus-a';
const B = 'campus-b';

const grant = (campusId: string | null, ...permissions: PermissionKey[]): Grant => ({
  roleId: 'r',
  roleName: 'R',
  campusId,
  permissions: new Set(permissions),
  dataScope: 'CAMPUS',
});
const ctx = (grants: Grant[], isPlatformAdmin = false) =>
  new AccessContext({
    userId: 'actor',
    organizationId: ORG,
    isPlatformAdmin,
    grants,
    organizationCampusIds: [A, B],
  });

describe('missingPermissionsForGrant', () => {
  const campusAdmin = ctx([grant(A, 'students:view', 'students:edit', 'users:manage')]);

  it('allows granting a subset at the actor’s campus', () => {
    expect(missingPermissionsForGrant(campusAdmin, ['students:view'], A)).toEqual([]);
  });

  it('blocks granting at another campus', () => {
    expect(missingPermissionsForGrant(campusAdmin, ['students:view'], B)).toEqual([
      'students:view',
    ]);
  });

  it('blocks organization-wide grants by a campus-scoped actor', () => {
    expect(missingPermissionsForGrant(campusAdmin, ['students:view'], null)).toEqual([
      'students:view',
    ]);
  });

  it('lists exactly the permissions the actor lacks', () => {
    expect(
      missingPermissionsForGrant(campusAdmin, ['students:view', 'payroll:view', 'roles:manage'], A),
    ).toEqual(['payroll:view', 'roles:manage']);
  });

  it('lets org-wide holders grant anywhere', () => {
    const orgAdmin = ctx([grant(null, 'students:view')]);
    expect(missingPermissionsForGrant(orgAdmin, ['students:view'], null)).toEqual([]);
    expect(missingPermissionsForGrant(orgAdmin, ['students:view'], B)).toEqual([]);
  });

  it('exempts platform admins', () => {
    expect(missingPermissionsForGrant(ctx([], true), ['payroll:approve'], null)).toEqual([]);
  });

  it('treats an empty permission set as always grantable', () => {
    expect(missingPermissionsForGrant(campusAdmin, [], null)).toEqual([]);
  });
});

describe('missingPermissionsForRoleDefinition', () => {
  it('requires organization-wide holding', () => {
    const campusAdmin = ctx([grant(A, 'students:view')]);
    expect(missingPermissionsForRoleDefinition(campusAdmin, ['students:view'])).toEqual([
      'students:view',
    ]);
    const orgAdmin = ctx([grant(null, 'students:view')]);
    expect(missingPermissionsForRoleDefinition(orgAdmin, ['students:view'])).toEqual([]);
  });
});

describe('canManageUser', () => {
  const target = (
    assignments: { campusId: string | null }[],
    extra: Partial<{ isPlatformAdmin: boolean; organizationId: string | null }> = {},
  ) => ({
    isPlatformAdmin: extra.isPlatformAdmin ?? false,
    organizationId: extra.organizationId === undefined ? ORG : extra.organizationId,
    assignments,
  });

  it('org-wide managers can manage any tenant user', () => {
    const orgAdmin = ctx([grant(null, 'users:manage')]);
    expect(canManageUser(orgAdmin, 'users:manage', target([{ campusId: null }]))).toBe(true);
    expect(canManageUser(orgAdmin, 'users:manage', target([{ campusId: B }]))).toBe(true);
  });

  it('campus managers can manage users fully inside their campuses', () => {
    const campusAdmin = ctx([grant(A, 'users:manage')]);
    expect(canManageUser(campusAdmin, 'users:manage', target([{ campusId: A }]))).toBe(true);
  });

  it('campus managers cannot manage users with org-wide or foreign-campus access', () => {
    const campusAdmin = ctx([grant(A, 'users:manage')]);
    expect(canManageUser(campusAdmin, 'users:manage', target([{ campusId: null }]))).toBe(false);
    expect(
      canManageUser(campusAdmin, 'users:manage', target([{ campusId: A }, { campusId: B }])),
    ).toBe(false);
  });

  it('nobody in a tenant can manage platform admins or users of other organizations', () => {
    const orgAdmin = ctx([grant(null, 'users:manage')]);
    expect(
      canManageUser(
        orgAdmin,
        'users:manage',
        target([], { isPlatformAdmin: true, organizationId: null }),
      ),
    ).toBe(false);
    expect(
      canManageUser(
        orgAdmin,
        'users:manage',
        target([{ campusId: null }], { organizationId: 'other-org' }),
      ),
    ).toBe(false);
  });

  it('platform admins can manage everyone', () => {
    expect(
      canManageUser(
        ctx([], true),
        'users:manage',
        target([], { isPlatformAdmin: true, organizationId: null }),
      ),
    ).toBe(true);
  });

  it('requires the specific permission', () => {
    const viewer = ctx([grant(null, 'users:view')]);
    expect(canManageUser(viewer, 'users:manage', target([{ campusId: A }]))).toBe(false);
  });
});
