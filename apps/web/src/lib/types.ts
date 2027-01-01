import type { PermissionKey, UserStatus } from '@school/shared';

/** Shape of GET /auth/me — the session bootstrap for the app shell. */
export interface SessionData {
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    avatarUrl: string | null;
    defaultCampusId: string | null;
    lastLoginAt: string | null;
    isPlatformAdmin: boolean;
  };
  roles: {
    assignmentId: string;
    roleId: string;
    roleName: string;
    campusId: string | null;
    campusName: string | null;
    expiresAt: string | null;
  }[];
  organization: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string | null;
    timezone: string;
    currency: string;
    locale: string;
  } | null;
  campuses: { id: string; name: string; code: string; logoUrl: string | null }[];
  permissions: PermissionKey[];
  permissionsByCampus: Record<string, PermissionKey[]>;
  /** A role requires two-step sign-in that isn't on yet; the app sends the user to set it up. */
  twoStepSetupRequired?: boolean;
}

export interface UserRow {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  status: UserStatus;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  mfaEnabledAt: string | null;
  createdAt: string;
  defaultCampusId: string | null;
  roles: {
    id: string;
    roleId: string;
    campusId: string | null;
    expiresAt: string | null;
    role: { name: string; isSystem: boolean };
    campus: { name: string; code: string } | null;
  }[];
}

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  systemKey: string | null;
  isSystem: boolean;
  defaultScope: 'ORGANIZATION' | 'CAMPUS';
  permissionCount: number;
  activeAssignmentCount: number;
}

export interface RoleDetail extends Omit<RoleRow, 'permissionCount'> {
  permissions: PermissionKey[];
}

export interface CampusRow {
  id: string;
  name: string;
  code: string;
  email: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  capacity: number | null;
  address: Record<string, string | null>;
  principalUserId: string | null;
  administratorUserId: string | null;
  principal: { id: string; firstName: string; lastName: string } | null;
  administrator: { id: string; firstName: string; lastName: string } | null;
  _count?: { classes: number; sections: number };
}

export interface AuditRow {
  id: string;
  campusId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  module: string;
  entityType: string;
  entityId: string | null;
  summary: string | null;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  ipAddress: string | null;
  createdAt: string;
}
