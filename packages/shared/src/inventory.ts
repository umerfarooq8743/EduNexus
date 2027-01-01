import { fromCents, toCents } from './finance.js';
import { monthRange } from './hr.js';

export const STOCK_MOVEMENT_TYPES = ['RECEIVE', 'ISSUE', 'RETURN', 'ADJUST'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];
export const STOCK_MOVEMENT_LABELS: Record<StockMovementType, string> = { RECEIVE: 'Received', ISSUE: 'Issued', RETURN: 'Returned', ADJUST: 'Corrected' };

export const PURCHASE_ORDER_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];
export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  PENDING: 'Awaiting approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  PARTIALLY_RECEIVED: 'Partly received',
  RECEIVED: 'Received',
  CLOSED: 'Closed short',
};

export const ASSET_STATUSES = ['IN_STORE', 'IN_USE', 'UNDER_REPAIR', 'DISPOSED'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = { IN_STORE: 'In store', IN_USE: 'In use', UNDER_REPAIR: 'Under repair', DISPOSED: 'Disposed of' };

export interface OrderLineAmounts {
  quantity: number;
  unitPrice: number;
  received: number;
}
/** Value of quantity × price summed over lines; each line is rounded to cents. */
export const orderValue = (lines: readonly OrderLineAmounts[], of: 'quantity' | 'received' = 'quantity'): number => fromCents(lines.reduce((t, l) => t + toCents((toCents(l[of]) * toCents(l.unitPrice)) / 10_000), 0));

/** Where an order stands after goods arrive. */
export function orderStatusAfterReceipt(lines: readonly OrderLineAmounts[]): 'APPROVED' | 'PARTIALLY_RECEIVED' | 'RECEIVED' {
  if (lines.every((l) => toCents(l.received) >= toCents(l.quantity))) return 'RECEIVED';
  return lines.some((l) => l.received > 0) ? 'PARTIALLY_RECEIVED' : 'APPROVED';
}

// ── Depreciation (register calculation; a month is posted to the books by a depreciation run) ──

export const USEFUL_LIFE_MAX_MONTHS = 1200;

export interface DepreciableAsset {
  cost: number;
  /** What the asset is expected to be worth at the end of its life; book value never goes below it. */
  salvageValue: number;
  usefulLifeMonths: number;
  /** The purchase date: depreciation runs from here. */
  startDate: string;
  /** Depreciation stops on the disposal date. */
  disposedOn?: string | null;
}

export interface DepreciationState {
  /** Whole months charged so far (at most the useful life). */
  months: number;
  /** The straight-line charge for one month. */
  monthly: number;
  accumulated: number;
  bookValue: number;
  fullyDepreciated: boolean;
}

const parts = (d: string) => d.split('-').map(Number) as [number, number, number];
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Whole months from one date to another. A month is complete on the same day of a later month, or on the last day of a
 * shorter month: 15 Jan → 14 Feb is 0, → 15 Feb is 1; 31 Jan → 28 Feb is 1.
 */
export function wholeMonthsBetween(from: string, to: string): number {
  if (to <= from) return 0;
  const [y1, m1, d1] = parts(from);
  const [y2, m2, d2] = parts(to);
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (d2 < d1 && d2 !== daysInMonth(y2, m2)) months -= 1;
  return Math.max(0, months);
}

/**
 * Straight-line depreciation on a date: (cost − salvage) ÷ useful life for each whole month since the start date,
 * counted until the disposal date and never past the useful life. Amounts are rounded to cents from the total, so the
 * last month brings the book value exactly to the salvage value.
 */
export function depreciationOn(a: DepreciableAsset, on: string): DepreciationState {
  const life = Math.max(1, Math.floor(a.usefulLifeMonths));
  const cost = toCents(a.cost);
  const base = Math.max(0, cost - Math.min(cost, toCents(a.salvageValue)));
  const until = a.disposedOn && a.disposedOn < on ? a.disposedOn : on;
  const months = Math.min(life, wholeMonthsBetween(a.startDate, until));
  const accumulated = months >= life ? base : Math.round((base * months) / life);
  return { months, monthly: fromCents(Math.round(base / life)), accumulated: fromCents(accumulated), bookValue: fromCents(cost - accumulated), fullyDepreciated: months >= life };
}

/** Depreciation charged from `from` to `to` (both inclusive). */
export function depreciationForPeriod(a: DepreciableAsset, from: string, to: string): number {
  if (to < from) return 0;
  const dayBefore = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return fromCents(toCents(depreciationOn(a, to).accumulated) - toCents(depreciationOn(a, dayBefore).accumulated));
}

export interface DepreciationYear {
  year: number;
  /** Months charged in the year. */
  months: number;
  opening: number;
  depreciation: number;
  accumulated: number;
  closing: number;
}

/** Year-by-year schedule (calendar years) from the start date until fully depreciated or disposed of. */
export function depreciationSchedule(a: DepreciableAsset): DepreciationYear[] {
  const rows: DepreciationYear[] = [];
  const first = parts(a.startDate)[0];
  const lastYear = a.disposedOn ? parts(a.disposedOn)[0] : Infinity;
  let previous = depreciationOn(a, a.startDate);
  for (let year = first; year <= lastYear && rows.length < USEFUL_LIFE_MAX_MONTHS / 12 + 2; year++) {
    const end = depreciationOn(a, `${year}-12-31`);
    rows.push({ year, months: end.months - previous.months, opening: previous.bookValue, depreciation: fromCents(toCents(end.accumulated) - toCents(previous.accumulated)), accumulated: end.accumulated, closing: end.bookValue });
    if (end.fullyDepreciated) break;
    previous = end;
  }
  return rows;
}

// ── Posting depreciation to the books ───────────────────────────────────────

export interface DepreciationCharge<Id extends string = string> {
  id: Id;
  amount: number;
}

export interface MonthDepreciation<Id extends string = string> {
  from: string;
  to: string;
  /** Assets with something to charge in the month, in the order given. */
  lines: DepreciationCharge<Id>[];
  total: number;
}

/**
 * One month's straight-line charge per asset (`month` is `YYYY-MM`), from the same calculation as the register, so
 * posting every month in turn charges exactly what the register shows. Assets with nothing to charge (not bought yet,
 * disposed of, or fully depreciated) are left out.
 */
export function monthDepreciation<Id extends string>(assets: readonly { id: Id; asset: DepreciableAsset }[], month: string): MonthDepreciation<Id> {
  const { startDate: from, endDate: to } = monthRange(month);
  const lines = assets.map((a) => ({ id: a.id, amount: depreciationForPeriod(a.asset, from, to) })).filter((l) => l.amount > 0);
  return { from, to, lines, total: fromCents(lines.reduce((t, l) => t + toCents(l.amount), 0)) };
}

/** The depreciation journal: debit the expense, credit accumulated depreciation (the contra-asset). */
export function depreciationJournalLines(total: number, accounts: { expense: string; accumulated: string }): { accountId: string; debit: number; credit: number }[] {
  return [
    { accountId: accounts.expense, debit: total, credit: 0 },
    { accountId: accounts.accumulated, debit: 0, credit: total },
  ];
}

export const DEPRECIATION_RUN_STATUSES = ['POSTED', 'REVERSED'] as const;
export type DepreciationRunStatus = (typeof DEPRECIATION_RUN_STATUSES)[number];
export const DEPRECIATION_RUN_STATUS_LABELS: Record<DepreciationRunStatus, string> = { POSTED: 'Posted', REVERSED: 'Reversed' };
