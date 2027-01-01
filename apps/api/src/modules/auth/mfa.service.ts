import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { MfaDisableInput, MfaEnableInput, MfaSetupInput } from '@school/validation';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { hashToken, verifyPassword } from './crypto.js';
import { decryptSecret, encryptSecret, matchTotp, newRecoveryCode, newTotpSecret, otpauthUri } from './totp.js';
import { rolesRequiringTwoStep } from './two-step-policy.js';

const RECOVERY_CODES = 10;
const ISSUER = 'EduNexus';

const fieldError = (path: string, message: string) => new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Validation failed', issues: [{ path, message }] });

/** Two-step sign-in with an authenticator app, plus one-time recovery codes. */
@Injectable()
export class MfaService {
  private readonly key: Buffer | null;
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) env: Env,
  ) {
    this.key = env.MFA_ENCRYPTION_KEY ? Buffer.from(env.MFA_ENCRYPTION_KEY, 'base64') : null;
  }

  private requireKey(): Buffer {
    if (!this.key) throw new ServiceUnavailableException('Two-step sign-in is not set up on this server. Ask your administrator to set MFA_ENCRYPTION_KEY.');
    return this.key;
  }

  async status(userId: string) {
    const [user, codesLeft, requiredBy] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabledAt: true } }),
      this.prisma.mfaRecoveryCode.count({ where: { userId, usedAt: null } }),
      this.requiredBy(userId),
    ]);
    return {
      available: this.key !== null,
      enabledAt: user.mfaEnabledAt,
      recoveryCodesLeft: user.mfaEnabledAt ? codesLeft : 0,
      /** The organization requires it for one of the user's roles: it must be on and can't be turned off. */
      required: requiredBy.length > 0,
      requiredBy,
    };
  }

  /** Roles of the user that require two-step sign-in. Empty when the server can't do two-step sign-in at all. */
  async requiredBy(userId: string): Promise<string[]> {
    return this.key ? rolesRequiringTwoStep(this.prisma, userId) : [];
  }

  /** Step 1: a new secret for the app. It isn't used for sign-in until a code from it is confirmed. */
  async setup(user: AuthenticatedUser, input: MfaSetupInput) {
    const key = this.requireKey();
    await this.assertPassword(user.id, input.password);
    const secret = newTotpSecret();
    const { count } = await this.prisma.user.updateMany({ where: { id: user.id, mfaEnabledAt: null }, data: { mfaSecret: encryptSecret(secret, key, user.id), mfaLastStep: null } });
    if (!count) throw new ConflictException('Two-step sign-in is already on.');
    return { secret, uri: otpauthUri(secret, user.email, ISSUER) };
  }

  /** Step 2: confirm a code. Returns the recovery codes, which are shown only this once. */
  async enable(user: AuthenticatedUser, input: MfaEnableInput): Promise<{ recoveryCodes: string[] }> {
    const key = this.requireKey();
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { mfaSecret: true, mfaEnabledAt: true } });
    if (u.mfaEnabledAt) throw new ConflictException('Two-step sign-in is already on.');
    if (!u.mfaSecret) throw new BadRequestException('Start the setup again.');
    const step = matchTotp(decryptSecret(u.mfaSecret, key, user.id), input.code);
    if (step === null) throw fieldError('code', 'This code is not right. Check the time on your phone and try the newest code.');
    const recoveryCodes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    const requiredBy = await this.requiredBy(user.id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: user.id, mfaEnabledAt: null, mfaSecret: u.mfaSecret }, data: { mfaEnabledAt: new Date(), mfaLastStep: step } });
      if (!count) throw new ConflictException('The setup changed in the meantime. Start again.');
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.mfaRecoveryCode.createMany({ data: recoveryCodes.map((c) => ({ userId: user.id, codeHash: hashToken(c) })) });
      // Other devices signed in with the password alone, so they have to sign in again.
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null, id: { not: user.sessionId } }, data: { revokedAt: new Date(), revokedReason: 'MFA_ENABLED' } });
      const why = requiredBy.length ? ` (required for ${requiredBy.join(', ')})` : '';
      await this.audit.record({ action: 'MFA_ENABLED', module: 'auth', entityType: 'User', entityId: user.id, summary: `Turned on two-step sign-in${why}; other devices signed out` }, tx);
    });
    return { recoveryCodes };
  }

  async disable(user: AuthenticatedUser, input: MfaDisableInput): Promise<void> {
    const requiredBy = await this.requiredBy(user.id);
    if (requiredBy.length) {
      throw new ForbiddenException(`Your organization requires two-step sign-in for ${requiredBy.join(', ')}, so it can't be turned off.`);
    }
    await this.assertPassword(user.id, input.password);
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { mfaEnabledAt: true } });
    if (!u.mfaEnabledAt) throw new ConflictException('Two-step sign-in is already off.');
    if (!(await this.verify(user.id, input.code))) throw fieldError('code', 'This code is not right.');
    await this.prisma.$transaction(async (tx) => {
      await this.clear(tx, user.id);
      await this.audit.record({ action: 'MFA_DISABLED', module: 'auth', entityType: 'User', entityId: user.id, summary: 'Turned off two-step sign-in' }, tx);
    });
  }

  /** Removes the second step from an account (its owner turned it off, or an administrator reset it). */
  async clear(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.user.update({ where: { id: userId }, data: { mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null } });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
  }

  /** Checks and uses up a code from the app or a recovery code. Each works once, also under concurrent requests. */
  async verify(userId: string, code: string): Promise<boolean> {
    if (code.length > 6) {
      const { count } = await this.prisma.mfaRecoveryCode.updateMany({ where: { userId, codeHash: hashToken(code), usedAt: null }, data: { usedAt: new Date() } });
      return count === 1;
    }
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaSecret: true } });
    if (!u.mfaSecret) return false;
    const step = matchTotp(decryptSecret(u.mfaSecret, this.requireKey(), userId), code);
    if (step === null) return false;
    const { count } = await this.prisma.user.updateMany({ where: { id: userId, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] }, data: { mfaLastStep: step } });
    return count === 1;
  }

  private async assertPassword(userId: string, password: string): Promise<void> {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (!u.passwordHash || !(await verifyPassword(u.passwordHash, password))) throw fieldError('password', 'This password is not right.');
  }
}
