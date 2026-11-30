import type { PermissionKey } from '@school/shared';
import type { AccessContext } from './access-context.js';

/**
 * Privilege-escalation rules.
 *
 * Nobody may hand out a capability they do not hold themselves, at the scope they hand it out:
 * - Granting an organization-wide assignment requires holding every permission org-wide.
 * - Granting a campus assignment requires holding every permission at that campus.
 * - Platform administrators are exempt.
 */
export function missingPermissionsForGrant(
  access: AccessContext,
  permissions: Iterable<PermissionKey>,
  campusId: string | null,
): PermissionKey[] {
  if (access.isPlatformAdmin) return [];
  const missing: PermissionKey[] = [];
  for (const p of permissions) {
    const held =
      campusId === null ? access.hasOrganizationWide(p) : access.hasAtCampus(p, campusId);
    if (!held) missing.push(p);
  }
  return missing;
}

/** Defining a role's permission set is organization-level: the editor must hold them org-wide. */
export function missingPermissionsForRoleDefinition(
  access: AccessContext,
  permissions: Iterable<PermissionKey>,
): PermissionKey[] {
  return missingPermissionsForGrant(access, permissions, null);
}

export interface TargetAssignment {
  campusId: string | null;
}

/**
 * Can the actor manage (edit/suspend/delete) a user with these active assignments?
 * - Org-wide managers can manage anyone in their organization (except platform admins).
 * - Campus managers can only manage users whose assignments all sit within their campuses.
 */
export function canManageUser(
  access: AccessContext,
  permission: PermissionKey,
  target: {
    isPlatformAdmin: boolean;
    organizationId: string | null;
    assignments: readonly TargetAssignment[];
  },
): boolean {
  if (target.isPlatformAdmin) return access.isPlatformAdmin;
  if (access.isPlatformAdmin) return true;
  if (!access.organizationId || target.organizationId !== access.organizationId) return false;
  if (access.hasOrganizationWide(permission)) return true;
  const allowed = new Set(access.campusesWith(permission));
  if (allowed.size === 0) return false;
  return target.assignments.every((a) => a.campusId !== null && allowed.has(a.campusId));
}
