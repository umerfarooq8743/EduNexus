import { z } from 'zod';
import { ASSET_STATUSES, PURCHASE_ORDER_STATUSES, USEFUL_LIFE_MAX_MONTHS } from '@school/shared';
import { codeSchema, dateSchema, idListQuery, idSchema, listQuerySchema, optionalEmailSchema, optionalText, phoneSchema, queryBoolean, requiredText } from './common.js';
import { periodSchema } from './finance.js';

const twoDecimals = (label: string) => z.coerce.number({ message: `${label} is required` }).max(9_999_999, 'Too large').multipleOf(0.01, 'Use at most two decimals');
const amount = (label: string) => twoDecimals(label).min(0, 'Use 0 or more');
const positive = (label: string) => twoDecimals(label).positive('Use more than 0');

export const supplierSchema = z.object({ name: requiredText('Name', 120), contactPerson: optionalText(120), phone: phoneSchema, email: optionalEmailSchema, address: optionalText(300), isActive: z.boolean().default(true) });
export type SupplierInput = z.infer<typeof supplierSchema>;

const itemFields = z.object({ name: requiredText('Name', 120), code: codeSchema, category: optionalText(80), unit: requiredText('Unit', 20), location: optionalText(80), reorderLevel: amount('Reorder level').default(0) });
export const stockItemSchema = itemFields.extend({ campusId: idSchema, openingQuantity: amount('Quantity').default(0) });
export type StockItemInput = z.infer<typeof stockItemSchema>;
export const updateStockItemSchema = itemFields.extend({ isActive: z.boolean() });
export type UpdateStockItemInput = z.infer<typeof updateStockItemSchema>;

/** ISSUE and RETURN move a quantity to or from someone; ADJUST sets the counted quantity. */
export const stockMovementSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ISSUE'), quantity: positive('Quantity'), note: requiredText('Issued to', 200) }),
  z.object({ type: z.literal('RETURN'), quantity: positive('Quantity'), note: requiredText('Returned by', 200) }),
  z.object({ type: z.literal('ADJUST'), counted: amount('Counted quantity'), note: requiredText('Reason', 200).pipe(z.string().min(5, 'Give a short reason')) }),
]);
export type StockMovementInput = z.infer<typeof stockMovementSchema>;

export const purchaseOrderSchema = z.object({
  campusId: idSchema,
  supplierId: idSchema,
  expectedOn: dateSchema.nullish(),
  note: optionalText(300),
  lines: z
    .array(z.object({ itemId: idSchema, quantity: positive('Quantity'), unitPrice: amount('Price') }))
    .min(1, 'Add at least one item')
    .max(100, 'Use at most 100 items')
    .refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'An item is listed twice'),
});
export type PurchaseOrderInput = z.infer<typeof purchaseOrderSchema>;
export const orderDecisionSchema = z
  .object({ decision: z.enum(['APPROVED', 'REJECTED']), note: optionalText(500) })
  .refine((v) => v.decision === 'APPROVED' || (v.note ?? '').length >= 5, { path: ['note'], message: 'Give a short reason' });
export type OrderDecisionInput = z.infer<typeof orderDecisionSchema>;
export const receiveOrderSchema = z.object({ lines: z.array(z.object({ lineId: idSchema, quantity: positive('Quantity') })).min(1, 'Enter what arrived').max(100) }).refine((v) => new Set(v.lines.map((l) => l.lineId)).size === v.lines.length, 'A line is listed twice');
export type ReceiveOrderInput = z.infer<typeof receiveOrderSchema>;
export const orderBillSchema = z.object({ accountId: idSchema, billReference: requiredText('Bill number', 80), billDate: dateSchema });
export type OrderBillInput = z.infer<typeof orderBillSchema>;

const assetFields = z.object({
  name: requiredText('Name', 120),
  category: optionalText(80),
  serialNumber: optionalText(80),
  status: z.enum(ASSET_STATUSES).default('IN_STORE'),
  location: optionalText(80),
  heldBy: optionalText(120),
  purchasedOn: dateSchema.nullish(),
  cost: amount('Cost').nullish(),
  warrantyUntil: dateSchema.nullish(),
  note: optionalText(300),
  /** Straight-line depreciation: useful life in months and the value left at the end. */
  usefulLifeMonths: z.coerce.number().int('Use whole months').min(1, 'Use at least 1 month').max(USEFUL_LIFE_MAX_MONTHS, 'Use at most 100 years').nullish(),
  salvageValue: amount('Salvage value').nullish(),
  /** When a disposed asset left; defaults to today. */
  disposedOn: dateSchema.nullish(),
});
interface AssetRuleFields {
  status: string;
  purchasedOn?: string | null;
  cost?: number | null;
  usefulLifeMonths?: number | null;
  salvageValue?: number | null;
  disposedOn?: string | null;
}
const assetRules = <T extends z.ZodType<AssetRuleFields>>(schema: T) =>
  schema
    .refine((a) => a.usefulLifeMonths == null || (a.cost != null && a.purchasedOn != null), { path: ['usefulLifeMonths'], message: 'Enter the cost and purchase date to depreciate this asset' })
    .refine((a) => a.salvageValue == null || (a.cost != null && a.salvageValue <= a.cost), { path: ['salvageValue'], message: 'The salvage value cannot be more than the cost' })
    .refine((a) => a.disposedOn == null || a.status === 'DISPOSED', { path: ['disposedOn'], message: 'Only a disposed asset has a disposal date' })
    .refine((a) => !a.disposedOn || !a.purchasedOn || a.disposedOn >= a.purchasedOn, { path: ['disposedOn'], message: 'The asset cannot leave before it was bought' });
export const assetSchema = assetRules(assetFields.extend({ campusId: idSchema, tag: optionalText(30) }));
export type AssetInput = z.infer<typeof assetSchema>;
export const updateAssetSchema = assetRules(assetFields);
export type UpdateAssetInput = z.infer<typeof updateAssetSchema>;

const byCampus = listQuerySchema.extend({ campusId: idSchema.optional() });
export const stockListQuerySchema = byCampus.extend({ low: queryBoolean.optional() });
export type StockListQuery = z.infer<typeof stockListQuerySchema>;
export const orderListQuerySchema = byCampus.extend({ status: z.enum(PURCHASE_ORDER_STATUSES).optional() });
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;
export const assetListQuerySchema = byCampus.extend({
  status: z.enum(ASSET_STATUSES).optional(),
  /** Exact tag, e.g. from a barcode scanner. */
  tag: z
    .string()
    .trim()
    .max(30)
    .transform((v) => v.toUpperCase())
    .optional(),
});
export type AssetListQuery = z.infer<typeof assetListQuerySchema>;

export const assetLabelsQuerySchema = z.object({ ids: idListQuery(500) }).refine((v) => v.ids.length > 0, { path: ['ids'], message: 'Choose the assets to label' });
export type AssetLabelsQuery = z.infer<typeof assetLabelsQuerySchema>;

/** Depreciation charged between two dates (both included), by asset. */
export const depreciationReportSchema = z
  .object({ campusId: idSchema.optional(), from: dateSchema, to: dateSchema })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'The end date must be on or after the start date' })
  .refine((v) => Number(v.to.slice(0, 4)) - Number(v.from.slice(0, 4)) <= 50, { path: ['from'], message: 'Choose at most 50 years' });
export type DepreciationReportInput = z.infer<typeof depreciationReportSchema>;

/** One month of depreciation posted to the books, for a campus or, when none is given, every campus in scope. */
export const depreciationPostSchema = z.object({ campusId: idSchema.optional(), month: periodSchema });
export type DepreciationPostInput = z.infer<typeof depreciationPostSchema>;
export const depreciationRunListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional() });
export type DepreciationRunListQuery = z.infer<typeof depreciationRunListQuerySchema>;
