import { z } from 'zod';
import { PASSWORD_MIN_LENGTH } from '@school/shared';
import { emailSchema } from './common.js';

/**
 * Password policy: minimum length plus at least three of four character classes.
 */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(128, 'Password must be at most 128 characters')
  .refine((pw) => {
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
    return classes >= 3;
  }, 'Use at least three of: lowercase, uppercase, numbers, symbols');

/** Six digits from an authenticator app, or a recovery code. Spaces and dashes are ignored. */
const mfaCode = z
  .string()
  .max(40)
  .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^(\d{6}|[A-Z2-7]{16})$/, 'Enter the 6-digit code, or a recovery code'));

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
  /** Needed only when the account uses two-step sign-in. */
  code: mfaCode.optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

const currentPassword = z.string().min(1, 'Password is required').max(128);
export const mfaSetupSchema = z.object({ password: currentPassword });
export type MfaSetupInput = z.infer<typeof mfaSetupSchema>;
export const mfaEnableSchema = z.object({ code: mfaCode });
export type MfaEnableInput = z.infer<typeof mfaEnableSchema>;
export const mfaDisableSchema = z.object({ password: currentPassword, code: mfaCode });
export type MfaDisableInput = z.infer<typeof mfaDisableSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

const tokenSchema = z.string().min(20).max(200);

export const resetPasswordSchema = z
  .object({
    token: tokenSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const acceptInvitationSchema = resetPasswordSchema;
export type AcceptInvitationInput = ResetPasswordInput;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    message: 'New password must differ from the current password',
    path: ['newPassword'],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
