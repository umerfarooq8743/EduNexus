import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionKey } from '@school/shared';
import type { Request } from 'express';
import type { AccessContext, DataScope } from './access-context.js';

export const IS_PUBLIC = 'access:public';
export const IS_AUTHENTICATED_ONLY = 'access:authenticated';
export const REQUIRED_PERMISSION = 'access:permission';

export type PermissionScopeLevel = 'campus' | 'organization' | 'platform';

export interface PermissionRequirement {
  permission: PermissionKey;
  /**
   * - campus (default): held at the selected campus, or at any campus for the all-campus view.
   * - organization: must be held organization-wide (org-level records such as subjects or roles).
   * - platform: platform administrators only.
   */
  level: PermissionScopeLevel;
}

/** Route is reachable without a session (login, password reset, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Route only needs a valid session (own profile, own sessions, logout). */
export const AuthenticatedOnly = () => SetMetadata(IS_AUTHENTICATED_ONLY, true);

export const ALLOWED_BEFORE_TWO_STEP = 'access:before-two-step';

/**
 * Route stays reachable while the user must still turn on two-step sign-in (their role requires it):
 * only sign-out, the session bootstrap and the enrolment steps. Every other route answers 403.
 */
export const AllowedBeforeTwoStep = () => SetMetadata(ALLOWED_BEFORE_TWO_STEP, true);

/** Route requires a permission. Routes with no access decorator are denied by default. */
export const RequirePermission = (
  permission: PermissionKey,
  level: PermissionScopeLevel = 'campus',
) => SetMetadata(REQUIRED_PERMISSION, { permission, level } satisfies PermissionRequirement);

export interface AuthenticatedUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  organizationId: string | null;
  isPlatformAdmin: boolean;
  sessionId: string;
  /** A role of this user requires two-step sign-in and it isn't on yet: only enrolment routes are open. */
  twoStepSetupRequired: boolean;
}

declare module 'express' {
  interface Request {
    user?: AuthenticatedUser;
    access?: AccessContext;
    scope?: DataScope;
  }
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.user) throw new Error('CurrentUser used on a route without authentication');
    return req.user;
  },
);

export const Access = createParamDecorator((_: unknown, ctx: ExecutionContext): AccessContext => {
  const req = ctx.switchToHttp().getRequest<Request>();
  if (!req.access) throw new Error('Access used on a route without authentication');
  return req.access;
});

/** The resolved data scope for the route's required permission. */
export const Scope = createParamDecorator((_: unknown, ctx: ExecutionContext): DataScope => {
  const req = ctx.switchToHttp().getRequest<Request>();
  if (!req.scope) throw new Error('Scope used on a route without a campus/organization permission');
  return req.scope;
});
