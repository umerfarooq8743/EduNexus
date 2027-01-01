import { z } from 'zod';
import { LIBRARY_COPY_STATUSES, LIBRARY_FINE_STATUSES, PAYMENT_METHODS } from '@school/shared';
import { dateSchema, idListQuery, idSchema, listQuerySchema, optionalText, queryBoolean, requiredText } from './common.js';

const money = z.coerce.number().min(0, 'Use 0 or more').max(9_999_999, 'Too large').multipleOf(0.01, 'Use at most two decimals');
const count = (label: string, min: number, max: number) => z.coerce.number({ message: `${label} is required` }).int('Use a whole number').min(min, `Use at least ${min}`).max(max, `Use at most ${max}`);

export const librarySettingsSchema = z.object({
  studentDays: count('Days', 1, 365),
  staffDays: count('Days', 1, 365),
  studentLimit: count('Limit', 1, 100),
  staffLimit: count('Limit', 1, 100),
  maxRenewals: count('Renewals', 0, 20),
  finePerDay: money.max(10_000, 'Too large'),
});
export type LibrarySettingsInput = z.infer<typeof librarySettingsSchema>;

const bookFields = z.object({
  title: requiredText('Title', 200),
  author: requiredText('Author', 150),
  isbn: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
    .pipe(z.union([z.string().regex(/^(\d{9}[\dX]|\d{13})$/, 'Enter a 10 or 13 digit ISBN'), z.literal('')]))
    .nullish()
    .transform((v) => (v ? v : null)),
  publisher: optionalText(150),
  category: optionalText(80),
  shelf: optionalText(40),
  price: money.nullish(),
});
export const libraryBookSchema = bookFields.extend({ campusId: idSchema, copies: count('Copies', 0, 200).default(1) });
export type LibraryBookInput = z.infer<typeof libraryBookSchema>;
export const updateLibraryBookSchema = bookFields.extend({ isActive: z.boolean() });
export type UpdateLibraryBookInput = z.infer<typeof updateLibraryBookSchema>;
export const libraryBookListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional(), available: queryBoolean.optional() });
export type LibraryBookListQuery = z.infer<typeof libraryBookListQuerySchema>;

/** Books read from a spreadsheet. Copy numbers are for books that already carry a label. */
export const importBooksSchema = z.object({
  campusId: idSchema,
  dryRun: z.boolean().default(false),
  rows: z
    .array(
      bookFields.extend({
        copies: count('Copies', 0, 200).nullish(),
        copyNumbers: z
          .array(
            z
              .string()
              .trim()
              .max(30)
              .regex(/^[A-Za-z0-9][A-Za-z0-9/_-]*$/, 'Copy numbers can have letters, numbers, dashes, slashes and underscores')
              .transform((v) => v.toUpperCase()),
          )
          .max(200)
          .default([]),
      }),
    )
    .min(1, 'The file has no books')
    .max(2000, 'Import at most 2,000 books at a time'),
});
export type ImportBooksInput = z.infer<typeof importBooksSchema>;

/** Add copies with generated numbers, or one copy with its own number (for books already labelled). */
export const libraryCopiesSchema = z
  .object({
    count: count('Copies', 1, 200).default(1),
    accessionNumber: z
      .string()
      .trim()
      .max(30)
      .regex(/^[A-Za-z0-9][A-Za-z0-9/_-]*$/, 'Use letters, numbers, dashes, slashes or underscores')
      .transform((v) => v.toUpperCase())
      .nullish(),
  })
  .refine((v) => !v.accessionNumber || v.count === 1, { path: ['count'], message: 'A number can only be given to one copy' });
export type LibraryCopiesInput = z.infer<typeof libraryCopiesSchema>;
/** A copy goes on loan or comes back only through issue and return. */
export const updateLibraryCopySchema = z.object({ status: z.enum(LIBRARY_COPY_STATUSES).exclude(['ON_LOAN']), note: optionalText(300) });
export type UpdateLibraryCopyInput = z.infer<typeof updateLibraryCopySchema>;

export const issueBookSchema = z
  .object({
    accessionNumber: requiredText('Copy number', 30).transform((v) => v.toUpperCase()),
    studentId: idSchema.nullish(),
    employeeId: idSchema.nullish(),
    dueDate: dateSchema.nullish(),
  })
  .refine((v) => Boolean(v.studentId) !== Boolean(v.employeeId), { path: ['studentId'], message: 'Choose one student or one employee' });
export type IssueBookInput = z.infer<typeof issueBookSchema>;

export const returnBookSchema = z
  .object({ isLost: z.boolean().default(false), replacementCharge: money.default(0), note: optionalText(300) })
  .refine((v) => v.isLost || v.replacementCharge === 0, { path: ['replacementCharge'], message: 'A replacement charge is only for lost books' });
export type ReturnBookInput = z.infer<typeof returnBookSchema>;

export const libraryFineSchema = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('PAID'), paidOn: dateSchema, method: z.enum(PAYMENT_METHODS), reference: optionalText(80) })
    .refine((v) => v.method === 'CASH' || (v.reference ?? '').length > 0, { path: ['reference'], message: 'Enter the payment reference' }),
  z.object({ action: z.literal('WAIVED'), note: requiredText('Reason', 300).pipe(z.string().min(5, 'Give a short reason')) }),
]);
export type LibraryFineInput = z.infer<typeof libraryFineSchema>;

export const libraryLoanListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  studentId: idSchema.optional(),
  employeeId: idSchema.optional(),
  view: z.enum(['OPEN', 'OVERDUE', 'RETURNED']).optional(),
  fineStatus: z.enum(LIBRARY_FINE_STATUSES).optional(),
  /** Exact copy number, e.g. from a barcode scanner. */
  accessionNumber: z
    .string()
    .trim()
    .max(30)
    .transform((v) => v.toUpperCase())
    .optional(),
});
export type LibraryLoanListQuery = z.infer<typeof libraryLoanListQuerySchema>;

/** Labels for whole books (every copy) and/or single copies. */
export const libraryLabelsQuerySchema = z
  .object({ bookIds: idListQuery(200).default([]), copyIds: idListQuery(500).default([]) })
  .refine((v) => v.bookIds.length + v.copyIds.length > 0, { path: ['copyIds'], message: 'Choose the books or copies to label' });
export type LibraryLabelsQuery = z.infer<typeof libraryLabelsQuerySchema>;
