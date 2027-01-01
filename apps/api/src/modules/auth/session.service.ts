import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { generateToken, hashToken } from './crypto.js';
import { requiredTwoStepAssignments } from './two-step-policy.js';

/** Refresh `last_seen_at` at most this often, to avoid a write on every request. */
const TOUCH_INTERVAL_MS = 60_000;

export interface SessionMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get ttlMs(): number {
    return this.env.SESSION_TTL_HOURS * 3_600_000;
  }

  async create(
    userId: string,
    meta: SessionMeta,
  ): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
    const token = generateToken();
    const expiresAt = new Date(Date.now() + this.ttlMs);
    const session = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        ipAddress: meta.ipAddress?.slice(0, 64) ?? null,
        userAgent: meta.userAgent?.slice(0, 500) ?? null,
        expiresAt,
      },
      select: { id: true },
    });
    return { token, sessionId: session.id, expiresAt };
  }

  /** Returns the authenticated user for a raw session token, or null if the session is not usable. */
  async validate(token: string | undefined): Promise<AuthenticatedUser | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        expiresAt: true,
        revokedAt: true,
        lastSeenAt: true,
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            status: true,
            deletedAt: true,
            organizationId: true,
            isPlatformAdmin: true,
            mfaEnabledAt: true,
            organization: { select: { status: true } },
            // One is enough to know that a role requires two-step sign-in.
            roles: { where: requiredTwoStepAssignments(), select: { id: true }, take: 1 },
          },
        },
      },
    });
    if (!session || session.revokedAt) return null;

    const now = Date.now();
    const idleLimit = this.env.SESSION_IDLE_MINUTES * 60_000;
    if (session.expiresAt.getTime() <= now || now - session.lastSeenAt.getTime() > idleLimit) {
      await this.revoke(session.id, 'EXPIRED');
      return null;
    }

    const { user } = session;
    if (user.deletedAt || user.status !== 'ACTIVE') return null;
    if (user.organization && user.organization.status !== 'ACTIVE') return null;

    if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { lastSeenAt: new Date(now) },
      });
    }

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      organizationId: user.organizationId,
      isPlatformAdmin: user.isPlatformAdmin,
      sessionId: session.id,
      // Without MFA_ENCRYPTION_KEY nobody could turn it on, so the requirement can't apply (see documentation).
      twoStepSetupRequired: !!this.env.MFA_ENCRYPTION_KEY && !user.mfaEnabledAt && user.roles.length > 0,
    };
  }

  async revoke(sessionId: string, reason: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  async revokeAllForUser(
    userId: string,
    reason: string,
    exceptSessionId?: string,
  ): Promise<number> {
    const result = await this.prisma.session.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return result.count;
  }

  listActive(userId: string) {
    return this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        lastSeenAt: true,
        expiresAt: true,
      },
      orderBy: { lastSeenAt: 'desc' },
    });
  }
}
