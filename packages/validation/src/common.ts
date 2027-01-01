import { z } from 'zod';
import { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX } from '@school/shared';

export const idSchema = z.uuid({ message: 'Invalid identifier' });

export const requiredText = (label: string, max = 200) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

/** Optional free text: empty strings are normalised to null. */
export const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max, `Must be at most ${max} characters`)
    .nullish()
    .transform((v) => (v ? v : null));

export const codeSchema = z
  .string()
  .trim()
  .min(1, 'Code is required')
  .max(20, 'Code must be at most 20 characters')
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'Use letters, numbers, dashes or underscores')
  .transform((v) => v.toUpperCase());

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Enter a valid email address' }));

export const optionalEmailSchema = z
  .union([emailSchema, z.literal('')])
  .nullish()
  .transform((v) => (v ? v : null));

export const phoneSchema = z
  .union([
    z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{6,20}$/, 'Enter a valid phone number'),
    z.literal(''),
  ])
  .nullish()
  .transform((v) => (v ? v : null));

/** Calendar date in ISO `YYYY-MM-DD` form. */
export const dateSchema = z.iso.date({ message: 'Enter a valid date (YYYY-MM-DD)' });

/** Wall-clock time `HH:mm` (24h). */
export const timeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a valid time (HH:mm)');

export const urlSchema = z
  .union([z.url({ message: 'Enter a valid URL' }), z.literal('')])
  .nullish()
  .transform((v) => (v ? v : null));

export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #4F46E5');

/** Query-string booleans: "true"/"false"/"1"/"0". */
export const queryBoolean = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

/** Comma-separated ids in a query string (`?ids=a,b,c`), at most `max`, without repeats. */
export const idListQuery = (max: number) =>
  z
    .string()
    .trim()
    .max(max * 37)
    .transform((v) => [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean))])
    .pipe(z.array(idSchema).max(max, `Choose at most ${max}`));

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
  search: z.string().trim().max(100).optional(),
  sortBy: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]*$/)
    .max(50)
    .optional(),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
  isActive: queryBoolean.optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const toggleActiveSchema = z.object({ isActive: z.boolean() });
export type ToggleActiveInput = z.infer<typeof toggleActiveSchema>;

export const addressSchema = z.object({
  line1: optionalText(200),
  line2: optionalText(200),
  city: optionalText(100),
  state: optionalText(100),
  postalCode: optionalText(20),
  country: optionalText(100),
});
export type AddressInput = z.infer<typeof addressSchema>;

export const EMPTY_ADDRESS: AddressInput = {
  line1: null,
  line2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
};
