import { z } from 'zod';
import { USER_STATUSES } from '@school/shared';
import { emailSchema, idSchema, listQuerySchema, phoneSchema, requiredText } from './common.js';

export const roleAssignmentSchema = z.object({
  roleId: idSchema,
  /** null = organization-wide assignment (all campuses). */
  campusId: idSchema.nullable(),
  /** Optional expiry for temporary permissions (ISO date-time). */
  expiresAt: z.iso
    .datetime({ offset: true })
    .nullish()
    .transform((v) => v ?? null),
});
export type RoleAssignmentInput = z.infer<typeof roleAssignmentSchema>;

export const inviteUserSchema = z.object({
  firstName: requiredText('First name', 80),
  lastName: requiredText('Last name', 80),
  email: emailSchema,
  phone: phoneSchema,
  roleAssignments: z.array(roleAssignmentSchema).min(1, 'Assign at least one role').max(20),
  defaultCampusId: idSchema.nullish().transform((v) => v ?? null),
});
export type InviteUserInput = z.infer<typeof inviteUserSchema>;

export const updateUserSchema = z.object({
  firstName: requiredText('First name', 80).optional(),
  lastName: requiredText('Last name', 80).optional(),
  phone: phoneSchema.optional(),
  defaultCampusId: idSchema.nullish(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const setUserRolesSchema = z.object({
  roleAssignments: z.array(roleAssignmentSchema).max(20),
});
export type SetUserRolesInput = z.infer<typeof setUserRolesSchema>;

export const userListQuerySchema = listQuerySchema.extend({
  status: z.enum(USER_STATUSES).optional(),
  roleId: idSchema.optional(),
  campusId: idSchema.optional(),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

export const updateProfileSchema = z.object({
  firstName: requiredText('First name', 80),
  lastName: requiredText('Last name', 80),
  phone: phoneSchema,
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
