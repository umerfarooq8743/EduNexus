import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import {
  assetLabelsQuerySchema,
  assetListQuerySchema,
  depreciationPostSchema,
  depreciationReportSchema,
  depreciationRunListQuerySchema,
  assetSchema,
  listQuerySchema,
  orderBillSchema,
  orderDecisionSchema,
  orderListQuerySchema,
  purchaseOrderSchema,
  reverseJournalSchema,
  receiveOrderSchema,
  stockItemSchema,
  stockListQuerySchema,
  stockMovementSchema,
  supplierSchema,
  updateAssetSchema,
  updateStockItemSchema,
  type AssetInput,
  type AssetLabelsQuery,
  type AssetListQuery,
  type DepreciationPostInput,
  type DepreciationReportInput,
  type DepreciationRunListQuery,
  type ListQuery,
  type OrderBillInput,
  type OrderDecisionInput,
  type OrderListQuery,
  type PurchaseOrderInput,
  type ReceiveOrderInput,
  type ReverseJournalInput,
  type StockItemInput,
  type StockListQuery,
  type StockMovementInput,
  type SupplierInput,
  type UpdateAssetInput,
  type UpdateStockItemInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { DepreciationPostingService } from './depreciation-posting.service.js';
import { InventoryService } from './inventory.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Inventory')
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly depreciationPosting: DepreciationPostingService,
  ) {}

  @Get('suppliers')
  @RequirePermission('inventory:view')
  suppliers(@Scope() scope: DataScope, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.inventory.suppliers(scope, q);
  }

  @Post('suppliers')
  @RequirePermission('inventory:create')
  createSupplier(@Scope() scope: DataScope, @ZodBody(supplierSchema) body: SupplierInput) {
    return this.inventory.saveSupplier(scope, null, body);
  }

  @Put('suppliers/:id')
  @RequirePermission('inventory:edit')
  updateSupplier(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(supplierSchema) body: SupplierInput) {
    return this.inventory.saveSupplier(scope, id, body);
  }

  @Get('items')
  @RequirePermission('inventory:view')
  items(@Scope() scope: DataScope, @ZodQuery(stockListQuerySchema) q: StockListQuery) {
    return this.inventory.items(scope, q);
  }

  @Post('items')
  @RequirePermission('inventory:create')
  createItem(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(stockItemSchema) body: StockItemInput) {
    return this.inventory.createItem(scope, user.id, body);
  }

  @Put('items/:id')
  @RequirePermission('inventory:edit')
  updateItem(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateStockItemSchema) body: UpdateStockItemInput) {
    return this.inventory.updateItem(scope, id, body);
  }

  @Delete('items/:id')
  @HttpCode(204)
  @RequirePermission('inventory:delete')
  async removeItem(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.inventory.removeItem(scope, id);
  }

  @Get('items/:id/movements')
  @RequirePermission('inventory:view')
  movements(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.inventory.movements(scope, id, q);
  }

  @Post('items/:id/movements')
  @RequirePermission('inventory:edit')
  record(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(stockMovementSchema) body: StockMovementInput) {
    return this.inventory.record(scope, user.id, id, body);
  }

  @Get('orders')
  @RequirePermission('inventory:view')
  orders(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(orderListQuerySchema) q: OrderListQuery) {
    return this.inventory.orders(scope, access, user, q);
  }

  @Get('orders/:id')
  @RequirePermission('inventory:view')
  order(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.inventory.order(scope, access, user, id);
  }

  @Post('orders')
  @RequirePermission('inventory:create')
  createOrder(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(purchaseOrderSchema) body: PurchaseOrderInput) {
    return this.inventory.createOrder(scope, access, user, body);
  }

  /** Approve or reject; never by the requester. */
  @Post('orders/:id/decision')
  @RequirePermission('inventory:approve')
  decideOrder(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(orderDecisionSchema) body: OrderDecisionInput) {
    return this.inventory.decideOrder(scope, access, user, id, body);
  }

  @Post('orders/:id/cancel')
  @RequirePermission('inventory:view')
  cancelOrder(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.inventory.cancelOrder(scope, access, user, id);
  }

  @Post('orders/:id/receive')
  @RequirePermission('inventory:edit')
  receiveOrder(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(receiveOrderSchema) body: ReceiveOrderInput) {
    return this.inventory.receiveOrder(scope, access, user, id, body);
  }

  @Post('orders/:id/close')
  @RequirePermission('inventory:edit')
  closeOrder(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.inventory.closeOrder(scope, access, user, id);
  }

  /** Also needs `expenses:create`. */
  @Post('orders/:id/bill')
  @RequirePermission('inventory:edit')
  billOrder(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(orderBillSchema) body: OrderBillInput) {
    return this.inventory.billOrder(scope, access, user, id, body);
  }

  @Get('assets')
  @RequirePermission('inventory:view')
  assets(@Scope() scope: DataScope, @ZodQuery(assetListQuerySchema) q: AssetListQuery) {
    return this.inventory.assets(scope, q);
  }

  /** Straight-line depreciation for a period (register; months are posted through the runs below). */
  @Get('assets/depreciation')
  @RequirePermission('inventory:view')
  depreciation(@Scope() scope: DataScope, @ZodQuery(depreciationReportSchema) q: DepreciationReportInput) {
    return this.inventory.depreciationReport(scope, q);
  }

  @Post('assets/depreciation/export')
  @HttpCode(200)
  @RequirePermission('inventory:export')
  async exportDepreciation(@Scope() scope: DataScope, @ZodBody(depreciationReportSchema) body: DepreciationReportInput, @Res({ passthrough: true }) res: Response) {
    const { filename, csv } = await this.inventory.exportDepreciation(scope, body);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    return csv;
  }

  /** Months of depreciation posted to the books, by campus. */
  @Get('assets/depreciation/runs')
  @RequirePermission('finance:view')
  depreciationRuns(@Scope() scope: DataScope, @ZodQuery(depreciationRunListQuerySchema) q: DepreciationRunListQuery) {
    return this.depreciationPosting.runs(scope, q);
  }

  @Post('assets/depreciation/runs/preview')
  @HttpCode(200)
  @RequirePermission('finance:create')
  previewDepreciationRun(@Scope() scope: DataScope, @ZodBody(depreciationPostSchema) body: DepreciationPostInput) {
    return this.depreciationPosting.preview(scope, body);
  }

  /** One journal per campus for the month: debit depreciation, credit accumulated depreciation. */
  @Post('assets/depreciation/runs')
  @RequirePermission('finance:create')
  postDepreciationRun(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(depreciationPostSchema) body: DepreciationPostInput) {
    return this.depreciationPosting.post(scope, user.id, body);
  }

  @Post('assets/depreciation/runs/:id/reverse')
  @RequirePermission('finance:approve')
  reverseDepreciationRun(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(reverseJournalSchema) body: ReverseJournalInput) {
    return this.depreciationPosting.reverse(scope, user.id, id, body);
  }

  @Get('assets/labels')
  @RequirePermission('inventory:view')
  assetLabels(@Scope() scope: DataScope, @ZodQuery(assetLabelsQuerySchema) q: AssetLabelsQuery) {
    return this.inventory.assetLabels(scope, q);
  }

  @Get('assets/:id')
  @RequirePermission('inventory:view')
  asset(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.inventory.asset(scope, id);
  }

  @Post('assets')
  @RequirePermission('inventory:create')
  createAsset(@Scope() scope: DataScope, @ZodBody(assetSchema) body: AssetInput) {
    return this.inventory.createAsset(scope, body);
  }

  @Put('assets/:id')
  @RequirePermission('inventory:edit')
  updateAsset(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateAssetSchema) body: UpdateAssetInput) {
    return this.inventory.updateAsset(scope, id, body);
  }
}
