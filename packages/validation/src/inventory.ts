import { z } from 'zod';
import { ASSET_STATUSES, PURCHASE_ORDER_STATUSES } from '@school/shared';
import { codeSchema, dateSchema, idSchema, listQuerySchema, optionalEmailSchema, optionalText, phoneSchema, queryBoolean, requiredText } from './common.js';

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
});
export const assetSchema = assetFields.extend({ campusId: idSchema, tag: optionalText(30) });
export type AssetInput = z.infer<typeof assetSchema>;
export const updateAssetSchema = assetFields;
export type UpdateAssetInput = z.infer<typeof updateAssetSchema>;

const byCampus = listQuerySchema.extend({ campusId: idSchema.optional() });
export const stockListQuerySchema = byCampus.extend({ low: queryBoolean.optional() });
export type StockListQuery = z.infer<typeof stockListQuerySchema>;
export const orderListQuerySchema = byCampus.extend({ status: z.enum(PURCHASE_ORDER_STATUSES).optional() });
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;
export const assetListQuerySchema = byCampus.extend({ status: z.enum(ASSET_STATUSES).optional() });
export type AssetListQuery = z.infer<typeof assetListQuerySchema>;
