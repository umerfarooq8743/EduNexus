import { fromCents, toCents } from './finance.js';

export const LIBRARY_COPY_STATUSES = ['AVAILABLE', 'ON_LOAN', 'LOST', 'WITHDRAWN'] as const;
export type LibraryCopyStatus = (typeof LIBRARY_COPY_STATUSES)[number];
export const LIBRARY_COPY_STATUS_LABELS: Record<LibraryCopyStatus, string> = { AVAILABLE: 'Available', ON_LOAN: 'On loan', LOST: 'Lost', WITHDRAWN: 'Withdrawn' };

export const LIBRARY_FINE_STATUSES = ['NONE', 'DUE', 'PAID', 'WAIVED'] as const;
export type LibraryFineStatus = (typeof LIBRARY_FINE_STATUSES)[number];
export const LIBRARY_FINE_STATUS_LABELS: Record<LibraryFineStatus, string> = { NONE: 'No fine', DUE: 'Fine due', PAID: 'Fine paid', WAIVED: 'Fine waived' };

/** Whole calendar days a loan is past its due date (0 when it isn't). */
export function daysLate(dueDate: string, on: string): number {
  return Math.max(0, Math.round((Date.parse(`${on}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000));
}

/** Late fine: the daily rate for every calendar day past the due date. */
export const lateFine = (dueDate: string, returnedOn: string, finePerDay: number): number => fromCents(daysLate(dueDate, returnedOn) * toCents(finePerDay));
