import type { WorkflowLink } from '@/features/workflows/types';
import type { AssetStatus, DepreciationRunStatus, DepreciationState, DepreciationYear, PayoutStatus, PurchaseOrderStatus, StockMovementType } from '@school/shared';

interface Named {
  id: string;
  name: string;
}
interface Person {
  id: string;
  firstName: string;
  lastName: string;
}
export interface Supplier {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  isActive: boolean;
}
export interface StockItem {
  id: string;
  campusId: string;
  name: string;
  code: string;
  category: string | null;
  unit: string;
  location: string | null;
  reorderLevel: number;
  quantity: number;
  isActive: boolean;
  isLow: boolean;
  campus: Named;
}
export interface StockMovement {
  id: string;
  type: StockMovementType;
  quantity: number;
  balanceAfter: number;
  note: string;
  createdAt: string;
  createdBy: Person;
}
export interface PurchaseOrder {
  id: string;
  campusId: string;
  number: string;
  status: PurchaseOrderStatus;
  expectedOn: string | null;
  note: string | null;
  total: number;
  receivedValue: number;
  decisionNote: string | null;
  createdAt: string;
  campus: Named;
  supplier: Named;
  requestedBy: Person;
  decidedBy: Person | null;
  expense: { id: string; number: string; status: PayoutStatus } | null;
  lines: { id: string; quantity: number; unitPrice: number; received: number; item: { id: string; name: string; code: string; unit: string } }[];
  canDecide: boolean;
  canCancel: boolean;
  canReceive: boolean;
  canClose: boolean;
  canBill: boolean;
  workflow: WorkflowLink | null;
}
export interface Asset {
  id: string;
  campusId: string;
  tag: string;
  name: string;
  category: string | null;
  serialNumber: string | null;
  status: AssetStatus;
  location: string | null;
  heldBy: string | null;
  purchasedOn: string | null;
  cost: number | null;
  warrantyUntil: string | null;
  note: string | null;
  usefulLifeMonths: number | null;
  salvageValue: number | null;
  disposedOn: string | null;
  campus: Named;
  /** Null when the asset has no useful life, cost or purchase date. */
  depreciation: DepreciationState | null;
}
export interface AssetDetail extends Asset {
  schedule: DepreciationYear[];
}
export interface DepreciationReport {
  from: string;
  to: string;
  truncated: boolean;
  withoutLife: number;
  rows: (Pick<Asset, 'id' | 'tag' | 'name' | 'category' | 'status' | 'purchasedOn' | 'disposedOn' | 'campus'> & {
    cost: number;
    salvageValue: number | null;
    usefulLifeMonths: number;
    monthly: number;
    openingAccumulated: number;
    charge: number;
    closingAccumulated: number;
    bookValue: number;
    fullyDepreciated: boolean;
  })[];
  totals: { cost: number; charge: number; accumulated: number; bookValue: number };
}
/** A month of depreciation posted to the books for one campus. */
export interface DepreciationRun {
  id: string;
  campusId: string;
  month: string;
  total: number;
  status: DepreciationRunStatus;
  assetCount: number;
  createdAt: string;
  reversedAt: string | null;
  reverseReason: string | null;
  campus: Named;
  journal: { id: string; number: string; entryDate: string };
  reversalJournal: { id: string; number: string; entryDate: string } | null;
  postedBy: Person;
  reversedBy: Person | null;
}
export interface DepreciationPreview {
  month: string;
  from: string;
  to: string;
  withoutLife: number;
  /** What the campuses not posted yet would be charged. */
  total: number;
  campuses: { campus: Named; posted: DepreciationRun | null; total: number; rows: { asset: { id: string; tag: string; name: string }; amount: number }[] }[];
}
