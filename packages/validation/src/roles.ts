import { z } from 'zod';
import { ROLE_DATA_SCOPES, ROLE_SCOPES, isPermissionKey, type PermissionKey } from '@school/shared';
import { optionalText, requiredText } from './common.js';

export const permissionKeySchema = z
  .string()
  .refine((v): v is PermissionKey => isPermissionKey(v), { message: 'Unknown permission' });

const permissionListSchema = z
  .array(permissionKeySchema)
  .max(1000)
  .transform((list) => [...new Set(list)] as PermissionKey[]);

export const createRoleSchema = z.object({
  name: requiredText('Role name', 80),
  description: optionalText(300),
  defaultScope: z.enum(ROLE_SCOPES).default('CAMPUS'),
  dataScope: z.enum(ROLE_DATA_SCOPES).default('CAMPUS'),
  permissions: permissionListSchema,
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z.object({
  name: requiredText('Role name', 80).optional(),
  description: optionalText(300).optional(),
  defaultScope: z.enum(ROLE_SCOPES).optional(),
  dataScope: z.enum(ROLE_DATA_SCOPES).optional(),
  permissions: permissionListSchema.optional(),
});
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

export const cloneRoleSchema = z.object({ name: requiredText('Role name', 80) });
export type CloneRoleInput = z.infer<typeof cloneRoleSchema>;
