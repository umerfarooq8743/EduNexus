import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CAMPUS_HEADER, CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE, TWO_STEP_SETUP_REQUIRED } from '@school/shared';
import type { Request } from 'express';
import { RequestContext } from '../../common/request-context.js';
import { safeEqual } from '../auth/crypto.js';
import { SessionService } from '../auth/session.service.js';
import {
  ALLOWED_BEFORE_TWO_STEP,
  IS_AUTHENTICATED_ONLY,
  IS_PUBLIC,
  REQUIRED_PERMISSION,
  type PermissionRequirement,
} from './access.decorators.js';
import { AccessService } from './access.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ORGANIZATION_HEADER = 'x-organization-id';

function headerValue(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Global guard: authentication → CSRF → authorization. Deny-by-default:
 * a route without @Public, @AuthenticatedOnly or @RequirePermission is forbidden.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly accessService: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;

    const user = await this.sessions.validate(cookies[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException('Your session has expired. Please sign in again.');

    // CSRF: double-submit cookie for every state-changing request made with a session cookie.
    if (!SAFE_METHODS.has(req.method)) {
      const header = headerValue(req, CSRF_HEADER);
      const cookie = cookies[CSRF_COOKIE];
      if (!header || !cookie || !safeEqual(header, cookie)) {
        throw new ForbiddenException('Security check failed. Refresh the page and try again.');
      }
    }

    // Mandatory two-step sign-in: until it's on, the session reaches only the enrolment routes.
    if (user.twoStepSetupRequired && !this.reflector.getAllAndOverride<boolean>(ALLOWED_BEFORE_TWO_STEP, targets)) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Your organization requires two-step sign-in for your role. Turn it on to continue.',
        code: TWO_STEP_SETUP_REQUIRED,
      });
    }

    // Platform admins may act inside a specific organization.
    const actingOrg = headerValue(req, ORGANIZATION_HEADER);
    const access = await this.accessService.buildContext(
      user,
      user.isPlatformAdmin && actingOrg && UUID.test(actingOrg) ? actingOrg : undefined,
    );
    req.user = user;
    req.access = access;
    RequestContext.setActor({
      userId: user.id,
      name: `${user.firstName} ${user.lastName}`,
      organizationId: access.organizationId,
    });

    if (this.reflector.getAllAndOverride<boolean>(IS_AUTHENTICATED_ONLY, targets)) return true;

    const requirement = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
      REQUIRED_PERMISSION,
      targets,
    );
    if (!requirement) {
      throw new ForbiddenException('You do not have permission to perform this action.');
    }

    const denied = () =>
      new ForbiddenException('You do not have permission to perform this action.');

    switch (requirement.level) {
      case 'platform':
        if (!access.isPlatformAdmin) throw denied();
        return true;
      case 'organization': {
        if (!access.organizationId || !access.hasOrganizationWide(requirement.permission))
          throw denied();
        req.scope = {
          organizationId: access.organizationId,
          campusIds: access.campusesWith(requirement.permission),
          organizationWide: true,
        };
        return true;
      }
      case 'campus': {
        const requested = headerValue(req, CAMPUS_HEADER);
        if (requested && requested !== 'all' && !UUID.test(requested)) throw denied();
        const scope = access.resolveScope(requirement.permission, requested);
        if (!scope) throw denied();
        req.scope = scope;
        return true;
      }
    }
  }
}
