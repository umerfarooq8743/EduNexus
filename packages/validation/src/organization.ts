import { z } from 'zod';
import { CAMPUS_STATUSES, ORGANIZATION_STATUSES } from '@school/shared';
import {
  EMPTY_ADDRESS,
  addressSchema,
  codeSchema,
  emailSchema,
  idSchema,
  optionalEmailSchema,
  optionalText,
  phoneSchema,
  requiredText,
  urlSchema,
} from './common.js';

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Slug must be at least 3 characters')
  .max(50)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single dashes');

export const organizationProfileSchema = z.object({
  name: requiredText('Organization name', 150),
  legalName: optionalText(200),
  registrationNumber: optionalText(100),
  email: optionalEmailSchema,
  phone: phoneSchema,
  website: urlSchema,
  logoUrl: urlSchema,
  address: addressSchema.default(EMPTY_ADDRESS),
  timezone: z.string().trim().min(1).max(64).default('UTC'),
  currency: z
    .string()
    .trim()
    .length(3, 'Use a 3-letter ISO currency code')
    .transform((v) => v.toUpperCase())
    .default('USD'),
  locale: z.string().trim().min(2).max(20).default('en'),
});

/** Platform operation: register an organization together with its first administrator. */
export const createOrganizationSchema = organizationProfileSchema.extend({
  slug: slugSchema,
  admin: z.object({
    firstName: requiredText('First name', 80),
    lastName: requiredText('Last name', 80),
    email: emailSchema,
  }),
});
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

export const updateOrganizationSchema = organizationProfileSchema.partial();
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

export const setOrganizationStatusSchema = z.object({ status: z.enum(ORGANIZATION_STATUSES) });
export type SetOrganizationStatusInput = z.infer<typeof setOrganizationStatusSchema>;

export const campusSchema = z.object({
  name: requiredText('Campus name', 150),
  code: codeSchema,
  email: optionalEmailSchema,
  phone: phoneSchema,
  logoUrl: urlSchema,
  address: addressSchema.default(EMPTY_ADDRESS),
  principalUserId: idSchema.nullish().transform((v) => v ?? null),
  administratorUserId: idSchema.nullish().transform((v) => v ?? null),
  capacity: z.coerce
    .number()
    .int()
    .min(0)
    .max(100000)
    .nullish()
    .transform((v) => v ?? null),
  status: z.enum(CAMPUS_STATUSES).default('ACTIVE'),
});
export const createCampusSchema = campusSchema;
export type CreateCampusInput = z.infer<typeof createCampusSchema>;
export const updateCampusSchema = campusSchema.partial();
export type UpdateCampusInput = z.infer<typeof updateCampusSchema>;

/** Roles whose holders must use two-step sign-in. Replaces the whole list. */
export const twoStepPolicySchema = z.object({
  roleIds: z
    .array(idSchema)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, 'Each role can be listed only once'),
});
export type TwoStepPolicyInput = z.infer<typeof twoStepPolicySchema>;
