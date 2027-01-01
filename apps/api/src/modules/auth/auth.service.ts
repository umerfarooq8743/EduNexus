import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import type {
  AcceptInvitationInput,
  ChangePasswordInput,
  LoginInput,
  ResetPasswordInput,
  UpdateProfileInput,
} from '@school/validation';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { UserTokenType } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { generateToken, getDummyHash, hashPassword, hashToken, verifyPassword } from './crypto.js';
import { MailService } from './mail.service.js';
import { MfaService } from './mfa.service.js';
import { SessionService, type SessionMeta } from './session.service.js';

const INVALID_CREDENTIALS = 'Invalid email or password.';
const RESET_TOKEN_TTL_MS = 60 * 60_000; // 1 hour
export const INVITATION_TTL_MS = 7 * 24 * 3_600_000; // 7 days

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly mfa: MfaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async login(input: LoginInput, meta: SessionMeta) {
    const user = await this.prisma.user.findFirst({
      where: { email: input.email, deletedAt: null },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        passwordHash: true,
        status: true,
        organizationId: true,
        failedLoginCount: true,
        lockedUntil: true,
        mfaEnabledAt: true,
        organization: { select: { status: true } },
      },
    });

    const recordAttempt = (success: boolean, reason: string | null) =>
      this.prisma.loginAttempt.create({
        data: {
          email: input.email,
          userId: user?.id ?? null,
          success,
          reason,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent?.slice(0, 500) ?? null,
        },
      });

    if (!user || !user.passwordHash) {
      await verifyPassword(await getDummyHash(), input.password);
      await recordAttempt(false, user ? 'NO_PASSWORD' : 'UNKNOWN_EMAIL');
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      await recordAttempt(false, 'LOCKED');
      throw new HttpException(
        {
          statusCode: 429,
          error: 'Too Many Requests',
          message: 'Too many failed attempts. Try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    /** Counts towards the lockout, for a wrong password and a wrong code alike. */
    const fail = async (reason: 'BAD_PASSWORD' | 'BAD_CODE') => {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= this.env.LOGIN_MAX_ATTEMPTS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: lock
          ? {
              failedLoginCount: 0,
              lockedUntil: new Date(Date.now() + this.env.LOGIN_LOCKOUT_MINUTES * 60_000),
            }
          : { failedLoginCount: failed },
      });
      await recordAttempt(false, lock ? 'LOCKED_NOW' : reason);
      await this.audit.record({
        action: 'LOGIN_FAILED',
        module: 'auth',
        entityType: 'User',
        entityId: user.id,
        organizationId: user.organizationId,
        actorUserId: user.id,
        actorName: `${user.firstName} ${user.lastName}`,
        summary: lock ? 'Account locked after repeated failed sign-ins' : 'Failed sign-in',
      });
    };
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      await fail('BAD_PASSWORD');
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (user.status !== 'ACTIVE') {
      await recordAttempt(false, `STATUS_${user.status}`);
      throw new ForbiddenException(
        user.status === 'SUSPENDED'
          ? 'Your account is suspended. Contact your administrator.'
          : 'Your account is not active. Contact your administrator.',
      );
    }
    if (user.organization && user.organization.status !== 'ACTIVE') {
      await recordAttempt(false, 'ORG_INACTIVE');
      throw new ForbiddenException('Your organization is not active. Contact support.');
    }

    if (user.mfaEnabledAt) {
      const ask = (message: string) => new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', message, issues: [{ path: 'code', message }] });
      if (!input.code) {
        await recordAttempt(false, 'CODE_NEEDED');
        throw ask('Enter the code from your authenticator app.');
      }
      if (!(await this.mfa.verify(user.id, input.code))) {
        await fail('BAD_CODE');
        throw ask('This code is not right, or it was already used.');
      }
    }

    const session = await this.sessions.create(user.id, meta);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await recordAttempt(true, null);
    // A role requires two-step sign-in that isn't on yet: this session only reaches the enrolment steps.
    const requiredBy = user.mfaEnabledAt ? [] : await this.mfa.requiredBy(user.id);
    await this.audit.record({
      action: 'LOGIN',
      module: 'auth',
      entityType: 'Session',
      entityId: session.sessionId,
      organizationId: user.organizationId,
      actorUserId: user.id,
      actorName: `${user.firstName} ${user.lastName}`,
      summary: requiredBy.length
        ? `Signed in; must turn on two-step sign-in first (required for ${requiredBy.join(', ')})`
        : 'Signed in',
    });
    return { ...session, twoStepSetupRequired: requiredBy.length > 0 };
  }

  async logout(user: AuthenticatedUser): Promise<void> {
    await this.sessions.revoke(user.sessionId, 'LOGOUT');
    await this.audit.record({
      action: 'LOGOUT',
      module: 'auth',
      entityType: 'Session',
      entityId: user.sessionId,
      summary: 'Signed out',
    });
  }

  async me(user: AuthenticatedUser, access: AccessContext) {
    if (user.twoStepSetupRequired) return this.meBeforeTwoStep(user);
    const [profile, campuses] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          avatarUrl: true,
          defaultCampusId: true,
          lastLoginAt: true,
          isPlatformAdmin: true,
          roles: {
            where: {
              revokedAt: null,
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
            select: {
              id: true,
              campusId: true,
              expiresAt: true,
              role: { select: { id: true, name: true } },
              campus: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.campus.findMany({
        where: { id: { in: access.accessibleCampusIds() } },
        select: { id: true, name: true, code: true, logoUrl: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const organization = access.organizationId
      ? await this.prisma.organization.findUnique({
          where: { id: access.organizationId },
          select: {
            id: true,
            name: true,
            slug: true,
            logoUrl: true,
            timezone: true,
            currency: true,
            locale: true,
          },
        })
      : null;

    return {
      user: {
        id: profile.id,
        email: profile.email,
        firstName: profile.firstName,
        lastName: profile.lastName,
        phone: profile.phone,
        avatarUrl: profile.avatarUrl,
        defaultCampusId: profile.defaultCampusId,
        lastLoginAt: profile.lastLoginAt,
        isPlatformAdmin: profile.isPlatformAdmin,
      },
      roles: profile.roles.map((r) => ({
        assignmentId: r.id,
        roleId: r.role.id,
        roleName: r.role.name,
        campusId: r.campusId,
        campusName: r.campus?.name ?? null,
        expiresAt: r.expiresAt,
      })),
      organization,
      campuses,
      permissions: access.effectivePermissions(),
      permissionsByCampus: access.permissionsByCampus(),
      twoStepSetupRequired: false,
    };
  }

  /** Until required two-step sign-in is on, the session learns only who it is: no roles, campuses or permissions. */
  private async meBeforeTwoStep(user: AuthenticatedUser) {
    const profile = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { id: true, email: true, firstName: true, lastName: true, phone: true, avatarUrl: true, defaultCampusId: true, lastLoginAt: true, isPlatformAdmin: true },
    });
    const organization = user.organizationId
      ? await this.prisma.organization.findUnique({
          where: { id: user.organizationId },
          select: { id: true, name: true, slug: true, logoUrl: true, timezone: true, currency: true, locale: true },
        })
      : null;
    return { user: profile, roles: [], organization, campuses: [], permissions: [], permissionsByCampus: {}, twoStepSetupRequired: true };
  }

  async updateProfile(user: AuthenticatedUser, input: UpdateProfileInput) {
    const before = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { firstName: true, lastName: true, phone: true },
    });
    const after = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: user.id },
        data: input,
        select: { firstName: true, lastName: true, phone: true },
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'users',
          entityType: 'User',
          entityId: user.id,
          summary: 'Updated own profile',
          before,
          after: updated,
        },
        tx,
      );
      return updated;
    });
    return after;
  }

  /** Always resolves; never reveals whether the email exists. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null, status: 'ACTIVE' },
      select: { id: true, firstName: true, email: true },
    });
    if (!user) return;
    const token = await this.issueToken(user.id, 'PASSWORD_RESET', RESET_TOKEN_TTL_MS);
    await this.mail.send({
      to: user.email,
      subject: 'Reset your password',
      text: `Hello ${user.firstName},\n\nUse the link below to reset your password. It expires in 1 hour.\n\n${this.env.APP_URL}/reset-password?token=${token}\n\nIf you did not request this, you can ignore this email.`,
    });
  }

  async issueToken(
    userId: string,
    type: UserTokenType,
    ttlMs: number,
    createdById?: string,
  ): Promise<string> {
    const token = generateToken();
    await this.prisma.$transaction([
      // Invalidate earlier unused tokens of the same type.
      this.prisma.userToken.updateMany({
        where: { userId, type, usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.prisma.userToken.create({
        data: {
          userId,
          type,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + ttlMs),
          createdById,
        },
      }),
    ]);
    return token;
  }

  private async consumeToken(token: string, type: UserTokenType) {
    const record = await this.prisma.userToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, userId: true, type: true, usedAt: true, expiresAt: true },
    });
    if (
      !record ||
      record.type !== type ||
      record.usedAt ||
      record.expiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException('This link is invalid or has expired. Request a new one.');
    }
    return record;
  }

  async resetPassword(input: ResetPasswordInput): Promise<void> {
    const record = await this.consumeToken(input.token, 'PASSWORD_RESET');
    const passwordHash = await hashPassword(input.password);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.userToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw new BadRequestException('This link has already been used.');
      const user = await tx.user.update({
        where: { id: record.userId },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          failedLoginCount: 0,
          lockedUntil: null,
        },
        select: { id: true, organizationId: true, firstName: true, lastName: true },
      });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'PASSWORD_RESET' },
      });
      await this.audit.record(
        {
          action: 'PASSWORD_RESET',
          module: 'auth',
          entityType: 'User',
          entityId: user.id,
          organizationId: user.organizationId,
          actorUserId: user.id,
          actorName: `${user.firstName} ${user.lastName}`,
          summary: 'Password reset via email link; all sessions signed out',
        },
        tx,
      );
    });
  }

  async acceptInvitation(input: AcceptInvitationInput): Promise<void> {
    const record = await this.consumeToken(input.token, 'INVITATION');
    const passwordHash = await hashPassword(input.password);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.userToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1)
        throw new BadRequestException('This invitation has already been used.');
      const current = await tx.user.findUniqueOrThrow({
        where: { id: record.userId },
        select: { status: true },
      });
      if (current.status !== 'INVITED')
        throw new BadRequestException('This invitation is no longer valid.');
      const user = await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash, passwordChangedAt: new Date(), status: 'ACTIVE' },
        select: { id: true, organizationId: true, firstName: true, lastName: true },
      });
      await this.audit.record(
        {
          action: 'ACTIVATE',
          module: 'users',
          entityType: 'User',
          entityId: user.id,
          organizationId: user.organizationId,
          actorUserId: user.id,
          actorName: `${user.firstName} ${user.lastName}`,
          summary: 'Accepted invitation and activated account',
        },
        tx,
      );
    });
  }

  async changePassword(user: AuthenticatedUser, input: ChangePasswordInput): Promise<void> {
    const current = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (
      !current.passwordHash ||
      !(await verifyPassword(current.passwordHash, input.currentPassword))
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Validation failed',
        issues: [{ path: 'currentPassword', message: 'Current password is incorrect' }],
      });
    }
    const passwordHash = await hashPassword(input.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: new Date() },
      });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: user.sessionId } },
        data: { revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGED' },
      });
      await this.audit.record(
        {
          action: 'PASSWORD_CHANGED',
          module: 'auth',
          entityType: 'User',
          entityId: user.id,
          summary: 'Changed password; other sessions signed out',
        },
        tx,
      );
    });
  }

  listSessions(user: AuthenticatedUser) {
    return this.sessions
      .listActive(user.id)
      .then((list) => list.map((s) => ({ ...s, current: s.id === user.sessionId })));
  }

  async revokeSession(user: AuthenticatedUser, sessionId: string): Promise<void> {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId: user.id },
      select: { id: true },
    });
    if (!session) throw new UnauthorizedException('Session not found.');
    await this.sessions.revoke(session.id, 'USER_REVOKED');
    await this.audit.record({
      action: 'SESSION_REVOKED',
      module: 'auth',
      entityType: 'Session',
      entityId: session.id,
      summary: 'Signed out a device',
    });
  }

  async revokeOtherSessions(user: AuthenticatedUser): Promise<number> {
    const count = await this.sessions.revokeAllForUser(user.id, 'USER_REVOKED_ALL', user.sessionId);
    await this.audit.record({
      action: 'SESSION_REVOKED',
      module: 'auth',
      entityType: 'User',
      entityId: user.id,
      summary: `Signed out of ${count} other device(s)`,
    });
    return count;
  }

  loginHistory(userId: string) {
    return this.prisma.loginAttempt.findMany({
      where: { userId },
      select: {
        id: true,
        success: true,
        reason: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
