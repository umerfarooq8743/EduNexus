import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CSRF_COOKIE, SESSION_COOKIE } from '@school/shared';
import {
  acceptInvitationSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaDisableSchema,
  mfaEnableSchema,
  mfaSetupSchema,
  resetPasswordSchema,
  updateProfileSchema,
  type AcceptInvitationInput,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type LoginInput,
  type MfaDisableInput,
  type MfaEnableInput,
  type MfaSetupInput,
  type ResetPasswordInput,
  type UpdateProfileInput,
} from '@school/validation';
import type { CookieOptions, Request, Response } from 'express';
import { ENV, loadEnv, type Env } from '../../config/env.js';
import { ZodBody } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import {
  Access,
  AllowedBeforeTwoStep,
  AuthenticatedOnly,
  CurrentUser,
  Public,
  type AuthenticatedUser,
} from '../access/access.decorators.js';
import { AuthService } from './auth.service.js';
import { generateToken } from './crypto.js';
import { MfaService } from './mfa.service.js';

/** Stricter per-IP limit on credential endpoints (brute-force protection), configurable via env. */
const AUTH_THROTTLE = {
  default: { limit: () => loadEnv().AUTH_RATE_LIMIT_PER_MINUTE, ttl: 60_000 },
};

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private cookieBase(): CookieOptions {
    return { sameSite: 'lax', secure: this.env.COOKIE_SECURE, path: '/' };
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('login')
  @HttpCode(200)
  async login(
    @ZodBody(loginSchema) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.login(body, {
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    });
    const maxAge = session.expiresAt.getTime() - Date.now();
    res.cookie(SESSION_COOKIE, session.token, { ...this.cookieBase(), httpOnly: true, maxAge });
    // Readable by the web app so it can echo it in the CSRF header.
    res.cookie(CSRF_COOKIE, generateToken(24), { ...this.cookieBase(), httpOnly: false, maxAge });
    return { expiresAt: session.expiresAt, twoStepSetupRequired: session.twoStepSetupRequired };
  }

  @AuthenticatedOnly()
  @AllowedBeforeTwoStep()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(user);
    res.clearCookie(SESSION_COOKIE, this.cookieBase());
    res.clearCookie(CSRF_COOKIE, this.cookieBase());
  }

  @AuthenticatedOnly()
  @AllowedBeforeTwoStep()
  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser, @Access() access: AccessContext) {
    return this.auth.me(user, access);
  }

  @AuthenticatedOnly()
  @Patch('me')
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @ZodBody(updateProfileSchema) body: UpdateProfileInput,
  ) {
    return this.auth.updateProfile(user, body);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('forgot-password')
  @HttpCode(204)
  async forgotPassword(@ZodBody(forgotPasswordSchema) body: ForgotPasswordInput) {
    await this.auth.forgotPassword(body.email);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@ZodBody(resetPasswordSchema) body: ResetPasswordInput) {
    await this.auth.resetPassword(body);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('accept-invitation')
  @HttpCode(204)
  async acceptInvitation(@ZodBody(acceptInvitationSchema) body: AcceptInvitationInput) {
    await this.auth.acceptInvitation(body);
  }

  @AuthenticatedOnly()
  @Throttle(AUTH_THROTTLE)
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @ZodBody(changePasswordSchema) body: ChangePasswordInput,
  ) {
    await this.auth.changePassword(user, body);
  }

  @AuthenticatedOnly()
  @AllowedBeforeTwoStep()
  @Get('mfa')
  mfaStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.mfa.status(user.id);
  }

  @AuthenticatedOnly()
  @AllowedBeforeTwoStep()
  @Throttle(AUTH_THROTTLE)
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@CurrentUser() user: AuthenticatedUser, @ZodBody(mfaSetupSchema) body: MfaSetupInput) {
    return this.mfa.setup(user, body);
  }

  @AuthenticatedOnly()
  @AllowedBeforeTwoStep()
  @Throttle(AUTH_THROTTLE)
  @Post('mfa/enable')
  @HttpCode(200)
  mfaEnable(@CurrentUser() user: AuthenticatedUser, @ZodBody(mfaEnableSchema) body: MfaEnableInput) {
    return this.mfa.enable(user, body);
  }

  @AuthenticatedOnly()
  @Throttle(AUTH_THROTTLE)
  @Post('mfa/disable')
  @HttpCode(204)
  async mfaDisable(@CurrentUser() user: AuthenticatedUser, @ZodBody(mfaDisableSchema) body: MfaDisableInput) {
    await this.mfa.disable(user, body);
  }

  @AuthenticatedOnly()
  @Get('sessions')
  sessions(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.listSessions(user);
  }

  @AuthenticatedOnly()
  @Delete('sessions/:id')
  @HttpCode(204)
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.auth.revokeSession(user, id);
  }

  @AuthenticatedOnly()
  @Post('sessions/revoke-others')
  async revokeOthers(@CurrentUser() user: AuthenticatedUser) {
    return { revoked: await this.auth.revokeOtherSessions(user) };
  }

  @AuthenticatedOnly()
  @Get('login-history')
  loginHistory(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.loginHistory(user.id);
  }
}
