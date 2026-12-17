import {
  ALL_CAMPUSES,
  ALL_PERMISSION_KEYS,
  type PermissionKey,
  PLATFORM_PERMISSION_KEYS,
  type RoleDataScope,
} from '@school/shared';

/** One active role assignment, flattened to its permission set and campus binding. */
export interface Grant {
  roleId: string;
  roleName: string;
  /** null = organization-wide. */
  campusId: string | null;
  permissions: ReadonlySet<PermissionKey>;
  /** Record-level restriction of the role (teachers: assigned sections; students: own records). */
  dataScope: RoleDataScope;
}

/** Record-level restriction for a campus; campuses without a limit have full record access. */
export type RecordLimit = Exclude<RoleDataScope, 'CAMPUS'>;

export interface AccessContextInit {
  userId: string;
  organizationId: string | null;
  isPlatformAdmin: boolean;
  grants: readonly Grant[];
  /** Every active campus of the organization (used to expand org-wide grants). */
  organizationCampusIds: readonly string[];
}

/**
 * The data scope a request may touch for one permission.
 * `campusIds` is always an explicit list — never "everything" — so queries stay bounded.
 */
export interface DataScope {
  organizationId: string;
  campusIds: readonly string[];
  /** True when the permission is held organization-wide (needed for org-level records). */
  organizationWide: boolean;
  /**
   * Campuses where access is limited to assigned sections or own records. Present only when
   * at least one campus is limited; campuses not listed have full record access.
   */
  limits?: Readonly<Record<string, RecordLimit>>;
}

const DATA_SCOPE_BREADTH: Record<RoleDataScope, number> = {
  CAMPUS: 2,
  ASSIGNED_SECTIONS: 1,
  OWN_RECORDS: 0,
};

/**
 * Immutable, request-scoped authorization state.
 *
 * Rules (deny-by-default):
 * - Platform admins hold every permission, including platform permissions.
 * - Tenant users never hold platform permissions, whatever their roles say.
 * - An organization-wide grant applies to every campus of the organization.
 * - A campus-bound grant applies only to that campus, and only if it is an active campus.
 */
export class AccessContext {
  readonly userId: string;
  readonly organizationId: string | null;
  readonly isPlatformAdmin: boolean;
  private readonly grants: readonly Grant[];
  private readonly orgCampusIds: readonly string[];
  private readonly orgCampusSet: ReadonlySet<string>;

  constructor(init: AccessContextInit) {
    this.userId = init.userId;
    this.organizationId = init.organizationId;
    this.isPlatformAdmin = init.isPlatformAdmin;
    this.orgCampusIds = [...init.organizationCampusIds];
    this.orgCampusSet = new Set(init.organizationCampusIds);
    // Drop campus grants that point at campuses outside the organization (defense in depth).
    this.grants = init.grants.filter(
      (g) => g.campusId === null || this.orgCampusSet.has(g.campusId),
    );
  }

  private static isPlatformPermission(permission: PermissionKey): boolean {
    return PLATFORM_PERMISSION_KEYS.includes(permission);
  }

  /** Does the user hold this role at the campus (or organization-wide)? Used for workflow approval steps. */
  holdsRoleAt(roleId: string, campusId: string): boolean {
    return this.grants.some((g) => g.roleId === roleId && (g.campusId === null || g.campusId === campusId));
  }

  /** Role ids the user holds at a campus, including organization-wide roles. */
  roleIdsAt(campusId: string): string[] {
    return [...new Set(this.grants.filter((g) => g.campusId === null || g.campusId === campusId).map((g) => g.roleId))];
  }

  /** Does the user hold the permission organization-wide? */
  hasOrganizationWide(permission: PermissionKey): boolean {
    if (this.isPlatformAdmin) return true;
    if (AccessContext.isPlatformPermission(permission)) return false;
    return this.grants.some((g) => g.campusId === null && g.permissions.has(permission));
  }

  /** Campuses (explicit ids) where the user holds the permission. */
  campusesWith(permission: PermissionKey): string[] {
    if (this.hasOrganizationWide(permission)) return [...this.orgCampusIds];
    if (AccessContext.isPlatformPermission(permission)) return [];
    const ids = new Set<string>();
    for (const g of this.grants) {
      if (g.campusId !== null && g.permissions.has(permission)) ids.add(g.campusId);
    }
    return [...ids];
  }

  /** Holds the permission anywhere (org-wide or at least one campus)? */
  hasAny(permission: PermissionKey): boolean {
    return this.hasOrganizationWide(permission) || this.campusesWith(permission).length > 0;
  }

  /** Holds the permission at a specific campus? */
  hasAtCampus(permission: PermissionKey, campusId: string): boolean {
    if (!this.orgCampusSet.has(campusId)) return false;
    return this.campusesWith(permission).includes(campusId);
  }

  /**
   * Record-level limits for a permission at the given campuses. When several roles grant the
   * permission at a campus, the broadest data scope wins (CAMPUS > ASSIGNED_SECTIONS > OWN_RECORDS).
   */
  recordLimits(permission: PermissionKey, campusIds: readonly string[]): Record<string, RecordLimit> {
    const limits: Record<string, RecordLimit> = {};
    if (this.isPlatformAdmin) return limits;
    for (const campusId of campusIds) {
      let broadest: RoleDataScope | null = null;
      for (const g of this.grants) {
        if (!g.permissions.has(permission)) continue;
        if (g.campusId !== null && g.campusId !== campusId) continue;
        if (broadest === null || DATA_SCOPE_BREADTH[g.dataScope] > DATA_SCOPE_BREADTH[broadest]) {
          broadest = g.dataScope;
        }
      }
      if (broadest !== null && broadest !== 'CAMPUS') limits[campusId] = broadest;
    }
    return limits;
  }

  /**
   * Resolve the data scope for a permission, narrowed by the campus the user selected
   * in the UI (`x-campus-id`). Returns null when access must be denied.
   */
  resolveScope(permission: PermissionKey, requestedCampus: string | undefined): DataScope | null {
    if (!this.organizationId) return null;
    const allowed = this.campusesWith(permission);
    const organizationWide = this.hasOrganizationWide(permission);
    if (!organizationWide && allowed.length === 0) return null;

    let campusIds: string[];
    if (!requestedCampus || requestedCampus === ALL_CAMPUSES) {
      campusIds = allowed;
    } else {
      if (!allowed.includes(requestedCampus)) return null;
      campusIds = [requestedCampus];
    }
    const scope: DataScope = { organizationId: this.organizationId, campusIds, organizationWide };
    const limits = this.recordLimits(permission, campusIds);
    if (Object.keys(limits).length > 0) scope.limits = limits;
    return scope;
  }

  /** Union of permissions held anywhere — used by the UI to decide what to render. */
  effectivePermissions(): PermissionKey[] {
    if (this.isPlatformAdmin) return [...ALL_PERMISSION_KEYS];
    const all = new Set<PermissionKey>();
    for (const g of this.grants) {
      for (const p of g.permissions) {
        if (!AccessContext.isPlatformPermission(p)) all.add(p);
      }
    }
    return [...all].sort();
  }

  /** Campuses the user can see at all (any permission). */
  accessibleCampusIds(): string[] {
    if (this.isPlatformAdmin || this.grants.some((g) => g.campusId === null)) {
      return [...this.orgCampusIds];
    }
    return [
      ...new Set(this.grants.map((g) => g.campusId).filter((id): id is string => id !== null)),
    ];
  }

  /** Per-campus permission map for the UI campus switcher. */
  permissionsByCampus(): Record<string, PermissionKey[]> {
    const out: Record<string, PermissionKey[]> = {};
    for (const campusId of this.accessibleCampusIds()) {
      out[campusId] = this.effectivePermissions().filter((p) => this.hasAtCampus(p, campusId));
    }
    return out;
  }
}
