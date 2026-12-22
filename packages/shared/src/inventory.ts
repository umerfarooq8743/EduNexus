import { fromCents, toCents } from './finance.js';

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
