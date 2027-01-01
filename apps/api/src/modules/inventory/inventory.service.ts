import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ASSET_STATUS_LABELS, PURCHASE_ORDER_STATUS_LABELS, csvCell, depreciationForPeriod, depreciationOn, depreciationSchedule, fromCents, orderStatusAfterReceipt, orderValue, toCents, type DepreciableAsset, type PurchaseOrderStatus, type StockMovementType } from '@school/shared';
import type {
  AssetInput,
  AssetLabelsQuery,
  AssetListQuery,
  DepreciationReportInput,
  ListQuery,
  OrderBillInput,
  OrderDecisionInput,
  OrderListQuery,
  PurchaseOrderInput,
  ReceiveOrderInput,
  StockItemInput,
  StockListQuery,
  StockMovementInput,
  SupplierInput,
  UpdateAssetInput,
  UpdateStockItemInput,
} from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { ExpensesService } from '../finance/expenses.service.js';
import { assertCampus, financeCampuses as campusesIn, orgToday, yearOf } from '../finance/finance.helpers.js';
import { ModuleApprovalsService, type ModuleDecision, type WorkflowLink } from '../workflows/module-approvals.service.js';

type Db = Prisma.TransactionClient;

const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;
const ORDER_SELECT = {
  id: true,
  campusId: true,
  number: true,
  status: true,
  expectedOn: true,
  note: true,
  total: true,
  requestedById: true,
  decisionNote: true,
  createdAt: true,
  campus: { select: { id: true, name: true } },
  supplier: { select: { id: true, name: true } },
  requestedBy: PERSON,
  decidedBy: PERSON,
  expense: { select: { id: true, number: true, status: true } },
  lines: { select: { id: true, quantity: true, unitPrice: true, received: true, item: { select: { id: true, name: true, code: true, unit: true } } }, orderBy: { id: 'asc' } },
} as const satisfies Prisma.PurchaseOrderSelect;
type Order = Prisma.PurchaseOrderGetPayload<{ select: typeof ORDER_SELECT }>;

const amounts = (o: Pick<Order, 'lines'>) => o.lines.map((l) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), received: Number(l.received) }));

function duplicate(message: string) {
  return (e: unknown): never => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(message);
    throw e;
  };
}

/** Store room, suppliers, purchase orders and the asset register. */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly expenses: ExpensesService,
    private readonly approvals: ModuleApprovalsService,
  ) {
    // When the organization attaches a workflow to purchase orders, its last step approves the order here.
    approvals.register('PURCHASE_ORDER', {
      noun: 'purchase order',
      approve: async (tx, d) => this.applyDecision(tx, await this.pendingOrder(tx, d), d.userId, 'APPROVED', d.note, ` through ${d.request.number}`),
      reject: async (tx, d) => this.applyDecision(tx, await this.pendingOrder(tx, d), d.userId, 'REJECTED', d.note, ` through ${d.request.number}`),
      cancel: async (tx, d) => {
        const o = await this.pendingOrder(tx, d, false);
        await tx.purchaseOrder.update({ where: { id: o.id }, data: { status: 'CANCELLED' } });
        await this.log(tx, 'CANCEL', o, `Cancelled purchase order ${o.number}: its approval request ${d.request.number} was cancelled`);
      },
    });
  }

  // ── Suppliers (shared by all campuses) ─────────────────────────────────────

  async suppliers(scope: DataScope, q: ListQuery) {
    const where: Prisma.SupplierWhereInput = { organizationId: scope.organizationId, ...(q.isActive === undefined ? {} : { isActive: q.isActive }), ...searchWhere(q.search, ['name', 'contactPerson', 'phone']) };
    const [items, total] = await Promise.all([this.prisma.supplier.findMany({ where, orderBy: orderByFor(q, ['name'], [{ name: 'asc' }]), ...pageArgs(q) }), this.prisma.supplier.count({ where })]);
    return paginated(items, total, q);
  }

  async saveSupplier(scope: DataScope, id: string | null, input: SupplierInput) {
    const before = id ? await this.prisma.supplier.findFirst({ where: { id, organizationId: scope.organizationId } }) : null;
    if (id && !before) throw new NotFoundException('Supplier not found.');
    return this.prisma
      .$transaction(async (tx) => {
        const s = id ? await tx.supplier.update({ where: { id }, data: input }) : await tx.supplier.create({ data: { organizationId: scope.organizationId, ...input } });
        await this.audit.record({ action: id ? 'UPDATE' : 'CREATE', module: 'inventory', entityType: 'Supplier', entityId: s.id, summary: `${id ? 'Updated' : 'Added'} supplier ${s.name}`, before, after: s }, tx);
        return s;
      })
      .catch(duplicate('A supplier with this name already exists.'));
  }

  // ── Stock ──────────────────────────────────────────────────────────────────

  async items(scope: DataScope, q: StockListQuery) {
    const where: Prisma.StockItemWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: campusesIn(scope, q.campusId) },
      ...(q.isActive === undefined ? {} : { isActive: q.isActive }),
      ...(q.low ? { isActive: true, reorderLevel: { gt: 0 }, quantity: { lte: this.prisma.stockItem.fields.reorderLevel } } : {}),
      ...searchWhere(q.search, ['name', 'code', 'category', 'location']),
    };
    const [rows, total] = await Promise.all([
      this.prisma.stockItem.findMany({ where, include: { campus: { select: { id: true, name: true } } }, orderBy: orderByFor(q, ['name', 'code', 'quantity'], [{ name: 'asc' }]), ...pageArgs(q) }),
      this.prisma.stockItem.count({ where }),
    ]);
    return paginated(present(rows.map((i) => ({ ...i, isLow: i.isActive && i.reorderLevel.gt(0) && i.quantity.lte(i.reorderLevel) }))), total, q);
  }

  async createItem(scope: DataScope, userId: string, input: StockItemInput) {
    assertCampus(scope, input.campusId);
    const { openingQuantity, ...data } = input;
    return this.prisma
      .$transaction(async (tx) => {
        const i = await tx.stockItem.create({ data: { organizationId: scope.organizationId, ...data } });
        if (openingQuantity > 0) await this.move(tx, userId, i.id, 'ADJUST', openingQuantity, 'Opening stock');
        await this.audit.record({ action: 'CREATE', module: 'inventory', entityType: 'StockItem', entityId: i.id, campusId: i.campusId, summary: `Added stock item ${i.name} (${i.code})`, after: input }, tx);
        return present(await tx.stockItem.findUniqueOrThrow({ where: { id: i.id } }));
      })
      .catch(duplicate('This campus already has an item with this code.'));
  }

  async updateItem(scope: DataScope, id: string, input: UpdateStockItemInput) {
    const before = await this.findItem(scope, id);
    return this.prisma
      .$transaction(async (tx) => {
        const i = await tx.stockItem.update({ where: { id }, data: input });
        await this.audit.record({ action: 'UPDATE', module: 'inventory', entityType: 'StockItem', entityId: id, campusId: i.campusId, summary: `Updated stock item ${i.name}`, before, after: i }, tx);
        return present(i);
      })
      .catch(duplicate('This campus already has an item with this code.'));
  }

  async removeItem(scope: DataScope, id: string) {
    const i = await this.findItem(scope, id);
    if ((await this.prisma.stockMovement.count({ where: { itemId: id } })) + (await this.prisma.purchaseOrderLine.count({ where: { itemId: id } }))) throw new ConflictException('This item has stock history or orders. Mark it inactive instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.stockItem.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'inventory', entityType: 'StockItem', entityId: id, campusId: i.campusId, summary: `Deleted stock item ${i.name}`, before: i }, tx);
    });
  }

  async movements(scope: DataScope, itemId: string, q: ListQuery) {
    await this.findItem(scope, itemId);
    const where = { itemId };
    const [items, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        select: { id: true, type: true, quantity: true, balanceAfter: true, note: true, createdAt: true, createdBy: PERSON, orderLine: { select: { order: { select: { id: true, number: true } } } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q),
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    return paginated(present(items), total, q);
  }

  /** Issue to someone, take back, or correct the count. */
  async record(scope: DataScope, userId: string, id: string, input: StockMovementInput) {
    const i = await this.findItem(scope, id);
    if (!i.isActive && input.type === 'ISSUE') throw new ConflictException('This item is inactive.');
    return this.prisma.$transaction(async (tx) => {
      const quantity = input.type === 'ADJUST' ? input.counted - (await this.lockItem(tx, id)) : input.type === 'ISSUE' ? -input.quantity : input.quantity;
      if (Math.abs(quantity) < 0.005) throw new BadRequestException('The count matches the stock, so there is nothing to correct.');
      const m = await this.move(tx, userId, id, input.type, quantity, input.note);
      const verb = { ISSUE: 'Issued', RETURN: 'Took back', ADJUST: 'Corrected' }[input.type];
      await this.audit.record({ action: 'UPDATE', module: 'inventory', entityType: 'StockItem', entityId: id, campusId: i.campusId, summary: `${verb} ${Number(m.quantity.abs())} ${i.unit} of ${i.name}: ${input.note}` }, tx);
      return present(await tx.stockItem.findUniqueOrThrow({ where: { id } }));
    });
  }

  private async lockItem(tx: Db, id: string): Promise<number> {
    const rows = await tx.$queryRaw<{ quantity: Prisma.Decimal }[]>`SELECT "quantity" FROM "stock_items" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return Number(rows[0]!.quantity);
  }

  /** The only way stock changes: one movement and the item's quantity, together, never below zero. */
  private async move(tx: Db, userId: string, itemId: string, type: StockMovementType, quantity: number, note: string, orderLineId?: string) {
    const delta = new Prisma.Decimal(quantity).toDecimalPlaces(2);
    const { count } = await tx.stockItem.updateMany({ where: { id: itemId, quantity: { gte: delta.negated() } }, data: { quantity: { increment: delta } } });
    const item = await tx.stockItem.findUniqueOrThrow({ where: { id: itemId } });
    if (!count) throw new ConflictException(`Only ${Number(item.quantity)} ${item.unit} of ${item.name} in stock.`);
    return tx.stockMovement.create({ data: { organizationId: item.organizationId, campusId: item.campusId, itemId, type, quantity: delta, balanceAfter: item.quantity, note, orderLineId, createdById: userId } });
  }

  // ── Purchase orders ────────────────────────────────────────────────────────

  private view(access: AccessContext, user: AuthenticatedUser, o: Order, workflow: WorkflowLink | null = null) {
    const at = (p: Parameters<AccessContext['hasAtCampus']>[0]) => access.hasAtCampus(p, o.campusId);
    const own = o.requestedById === user.id;
    const some = o.lines.some((l) => l.received.gt(0));
    return present({
      ...o,
      receivedValue: orderValue(amounts(o), 'received'),
      // While a workflow decides the order, it is approved there, not here.
      workflow,
      canDecide: o.status === 'PENDING' && !own && at('inventory:approve') && workflow?.status !== 'PENDING',
      canCancel: (o.status === 'PENDING' && own && at('inventory:create')) || (o.status === 'APPROVED' && at('inventory:approve')),
      canReceive: (o.status === 'APPROVED' || o.status === 'PARTIALLY_RECEIVED') && at('inventory:edit'),
      canClose: o.status === 'PARTIALLY_RECEIVED' && at('inventory:edit'),
      canBill: some && (o.status === 'RECEIVED' || o.status === 'CLOSED') && billable(o) && at('expenses:create') && at('inventory:edit'),
    });
  }

  async orders(scope: DataScope, access: AccessContext, user: AuthenticatedUser, q: OrderListQuery) {
    const where: Prisma.PurchaseOrderWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: campusesIn(scope, q.campusId) },
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ number: { contains: q.search, mode: 'insensitive' } }, { supplier: { name: { contains: q.search, mode: 'insensitive' } } }, { lines: { some: { item: { name: { contains: q.search, mode: 'insensitive' } } } } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({ where, select: ORDER_SELECT, orderBy: orderByFor(q, ['number', 'total', 'createdAt'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    const links = await this.approvals.links(this.prisma, 'PURCHASE_ORDER', items.map((o) => o.id));
    return paginated(items.map((o) => this.view(access, user, o, links.get(o.id))), total, q);
  }

  async order(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string) {
    return this.view(access, user, await this.findOrder(this.prisma, scope, id), await this.approvals.link(this.prisma, 'PURCHASE_ORDER', id));
  }

  async createOrder(scope: DataScope, access: AccessContext, user: AuthenticatedUser, input: PurchaseOrderInput) {
    assertCampus(scope, input.campusId);
    const itemIds = input.lines.map((l) => l.itemId);
    const [supplier, items, today] = await Promise.all([
      this.prisma.supplier.count({ where: { id: input.supplierId, organizationId: scope.organizationId, isActive: true } }),
      this.prisma.stockItem.count({ where: { id: { in: itemIds }, organizationId: scope.organizationId, campusId: input.campusId, isActive: true } }),
      orgToday(this.prisma, scope.organizationId),
    ]);
    if (!supplier) throw new BadRequestException('Choose an active supplier.');
    if (items !== itemIds.length) throw new BadRequestException('Choose active items of this campus.');
    if (input.expectedOn && input.expectedOn < today) throw new BadRequestException('The expected date cannot be in the past.');
    const done = await this.prisma.$transaction(async (tx) => {
      const number = await nextSequenceNumber(tx, scope.organizationId, 'PO', yearOf(today));
      const total = orderValue(input.lines.map((l) => ({ ...l, received: 0 })));
      const o = await tx.purchaseOrder.create({
        data: {
          organizationId: scope.organizationId,
          campusId: input.campusId,
          number,
          supplierId: input.supplierId,
          expectedOn: input.expectedOn ? toDateOnly(input.expectedOn) : null,
          note: input.note,
          total,
          requestedById: user.id,
          lines: { create: input.lines },
        },
        select: ORDER_SELECT,
      });
      await this.log(tx, 'CREATE', o, `Requested purchase order ${number} from ${o.supplier.name} (${total.toFixed(2)})`);
      const requestId = await this.approvals.start(tx, {
        module: 'PURCHASE_ORDER',
        organizationId: scope.organizationId,
        campusId: o.campusId,
        recordId: o.id,
        requestedById: user.id,
        title: `Purchase order ${number} from ${o.supplier.name}`,
        details: [...o.lines.map((l) => `${Number(l.quantity)} ${l.item.unit} ${l.item.name} at ${Number(l.unitPrice).toFixed(2)} each`), o.note].filter(Boolean).join('\n'),
        amount: total,
      });
      return { requestId, view: this.view(access, user, o, await this.approvals.link(tx, 'PURCHASE_ORDER', o.id)) };
    });
    this.approvals.announce(done.requestId);
    return done.view;
  }

  async decideOrder(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: OrderDecisionInput) {
    const o = await this.findOrder(this.prisma, scope, id);
    if (o.requestedById === user.id) throw new ForbiddenException('You cannot decide your own request.');
    await this.approvals.assertNotRouted(this.prisma, 'PURCHASE_ORDER', id);
    return this.change(access, user, o, ['PENDING'], (tx) => this.applyDecision(tx, o, user.id, input.decision, input.note ?? null));
  }

  private async applyDecision(tx: Db, o: Order, userId: string, decision: 'APPROVED' | 'REJECTED', note: string | null, via = '') {
    await tx.purchaseOrder.update({ where: { id: o.id }, data: { status: decision, decidedById: userId, decidedAt: new Date(), decisionNote: note } });
    await this.log(tx, decision === 'APPROVED' ? 'APPROVE' : 'REJECT', o, `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} purchase order ${o.number}${via}${note ? `: ${note}` : ''}`);
  }

  /** The order a workflow is finishing (its row is already locked): still pending, and never decided by its requester. */
  private async pendingOrder(tx: Db, d: ModuleDecision, deciding = true) {
    const o = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: d.recordId }, select: ORDER_SELECT });
    if (o.status !== 'PENDING') throw new ConflictException(`This can't be done now. The order's status is “${PURCHASE_ORDER_STATUS_LABELS[o.status]}”.`);
    if (deciding && o.requestedById === d.userId) throw new ForbiddenException('You cannot decide your own request.');
    return o;
  }

  /** The requester withdraws a pending order; an approver cancels one that hasn't been delivered. */
  async cancelOrder(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string) {
    const o = await this.findOrder(this.prisma, scope, id);
    if (o.status === 'PENDING' ? o.requestedById !== user.id : !access.hasAtCampus('inventory:approve', o.campusId)) throw new ForbiddenException('You cannot cancel this order.');
    return this.change(access, user, o, ['PENDING', 'APPROVED'], async (tx) => {
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED' } });
      await this.log(tx, 'CANCEL', o, `Cancelled purchase order ${o.number}`);
      await this.approvals.cancelForRecord(tx, 'PURCHASE_ORDER', id, user.id, null);
    });
  }

  /** Puts delivered goods into stock. */
  async receiveOrder(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: ReceiveOrderInput) {
    const o = await this.findOrder(this.prisma, scope, id);
    return this.change(access, user, o, ['APPROVED', 'PARTIALLY_RECEIVED'], async (tx, current) => {
      const parts: string[] = [];
      // Items are updated in a fixed order so two deliveries can't deadlock.
      const lines = input.lines.map((l) => ({ ...l, line: current.lines.find((x) => x.id === l.lineId) })).sort((a, b) => (a.line?.item.id ?? '').localeCompare(b.line?.item.id ?? ''));
      for (const { line, quantity } of lines) {
        if (!line) throw new BadRequestException('One of the lines belongs to another order.');
        const left = line.quantity.minus(line.received);
        if (left.lt(quantity)) throw new BadRequestException(`Only ${Number(left)} ${line.item.unit} of ${line.item.name} are still to come.`);
        await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { received: { increment: quantity } } });
        await this.move(tx, user.id, line.item.id, 'RECEIVE', quantity, `${o.number} from ${o.supplier.name}`.slice(0, 200), line.id);
        parts.push(`${quantity} ${line.item.unit} ${line.item.name}`);
      }
      const after = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, select: ORDER_SELECT });
      await tx.purchaseOrder.update({ where: { id }, data: { status: orderStatusAfterReceipt(amounts(after)) } });
      await this.log(tx, 'UPDATE', o, `Received on ${o.number}: ${parts.join(', ')}`);
    });
  }

  /** The rest won't come: stop waiting for it. */
  async closeOrder(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string) {
    const o = await this.findOrder(this.prisma, scope, id);
    return this.change(access, user, o, ['PARTIALLY_RECEIVED'], async (tx) => {
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'CLOSED' } });
      await this.log(tx, 'UPDATE', o, `Closed purchase order ${o.number} with goods missing`);
    });
  }

  /** Sends the supplier's bill for what arrived to the normal expense approval and payment. */
  async billOrder(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: OrderBillInput) {
    const o = await this.findOrder(this.prisma, scope, id);
    if (!access.hasAtCampus('expenses:create', o.campusId)) throw new ForbiddenException('You do not have permission to request expenses.');
    if (o.status !== 'RECEIVED' && o.status !== 'CLOSED') throw new ConflictException('Bill an order once everything has arrived or it is closed.');
    if (!billable(o)) throw new ConflictException(`This order is already billed as ${o.expense!.number}.`);
    const amount = orderValue(amounts(o), 'received');
    if (amount <= 0) throw new BadRequestException('Nothing on this order has a price.');
    const expense = await this.expenses.create(scope, user.id, { campusId: o.campusId, accountId: input.accountId, payee: o.supplier.name, description: `Purchase order ${o.number}`, billReference: input.billReference, expenseDate: input.billDate, amount });
    // Two people billing at once: the second one's request is withdrawn again.
    const { count } = await this.prisma.purchaseOrder.updateMany({ where: { id, expenseId: o.expense?.id ?? null }, data: { expenseId: expense.id } });
    if (!count) {
      await this.expenses.withdraw(scope, user.id, expense.id);
      throw new ConflictException('This order was just billed by someone else.');
    }
    await this.log(this.prisma, 'UPDATE', o, `Billed ${o.number} as expense ${expense.number} (${amount.toFixed(2)})`);
    return this.order(scope, access, user, id);
  }

  /** Runs a step on the locked order if it is still in one of the expected states. */
  private change(access: AccessContext, user: AuthenticatedUser, o: Order, from: PurchaseOrderStatus[], step: (tx: Db, current: Order) => Promise<void>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${o.id}::uuid FOR UPDATE`;
      const current = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: o.id }, select: ORDER_SELECT });
      if (!from.includes(current.status)) throw new ConflictException(`This can't be done now. The order's status is “${PURCHASE_ORDER_STATUS_LABELS[current.status]}”.`);
      await step(tx, current);
      return this.view(access, user, await tx.purchaseOrder.findUniqueOrThrow({ where: { id: o.id }, select: ORDER_SELECT }), await this.approvals.link(tx, 'PURCHASE_ORDER', o.id));
    });
  }

  // ── Assets ─────────────────────────────────────────────────────────────────

  async assets(scope: DataScope, q: AssetListQuery) {
    const where: Prisma.AssetWhereInput = { organizationId: scope.organizationId, campusId: { in: campusesIn(scope, q.campusId) }, ...(q.status ? { status: q.status } : {}), ...(q.tag ? { tag: q.tag } : {}), ...searchWhere(q.search, ['tag', 'name', 'category', 'serialNumber', 'location', 'heldBy']) };
    const [items, total, today] = await Promise.all([
      this.prisma.asset.findMany({ where, include: { campus: { select: { id: true, name: true } } }, orderBy: orderByFor(q, ['tag', 'name', 'cost'], [{ tag: 'asc' }]), ...pageArgs(q) }),
      this.prisma.asset.count({ where }),
      orgToday(this.prisma, scope.organizationId),
    ]);
    return paginated(items.map((a) => ({ ...present(a), depreciation: depreciable(a) && depreciationOn(depreciable(a)!, today) })), total, q);
  }

  /** One asset with its depreciation today and its year-by-year schedule. */
  async asset(scope: DataScope, id: string) {
    const a = await this.prisma.asset.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, include: { campus: { select: { id: true, name: true } } } });
    if (!a) throw new NotFoundException('Asset not found.');
    const today = await orgToday(this.prisma, scope.organizationId);
    const d = depreciable(a);
    return { ...present(a), depreciation: d && depreciationOn(d, today), schedule: d ? depreciationSchedule(d) : [] };
  }

  /** Assets for a sheet of barcode labels. */
  async assetLabels(scope: DataScope, q: AssetLabelsQuery) {
    const items = await this.prisma.asset.findMany({ where: { id: { in: q.ids }, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, select: { id: true, tag: true, name: true, location: true, campus: { select: { name: true } } }, orderBy: { tag: 'asc' } });
    return { total: items.length, limit: 500, items };
  }

  /**
   * Straight-line depreciation by asset for a period: accumulated before it, charged in it, and the book value at its
   * end. A register calculation; `DepreciationPostingService` posts months to the books.
   */
  async depreciationReport(scope: DataScope, q: DepreciationReportInput) {
    const assets = await this.prisma.asset.findMany({
      where: { organizationId: scope.organizationId, campusId: { in: campusesIn(scope, q.campusId) }, usefulLifeMonths: { not: null }, purchasedOn: { lte: toDateOnly(q.to) }, OR: [{ disposedOn: null }, { disposedOn: { gte: toDateOnly(q.from) } }] },
      select: { id: true, tag: true, name: true, category: true, status: true, cost: true, salvageValue: true, usefulLifeMonths: true, purchasedOn: true, disposedOn: true, campus: { select: { id: true, name: true } } },
      orderBy: { tag: 'asc' },
      take: 5001,
    });
    const without = await this.prisma.asset.count({ where: { organizationId: scope.organizationId, campusId: { in: campusesIn(scope, q.campusId) }, usefulLifeMonths: null, status: { not: 'DISPOSED' } } });
    const dayBefore = fromDateOnly(new Date(toDateOnly(q.from).getTime() - 86_400_000));
    const rows = assets.slice(0, 5000).map((a) => {
      const d = depreciable(a)!;
      const end = depreciationOn(d, q.to);
      return { ...present(a), monthly: end.monthly, openingAccumulated: depreciationOn(d, dayBefore).accumulated, charge: depreciationForPeriod(d, q.from, q.to), closingAccumulated: end.accumulated, bookValue: end.bookValue, fullyDepreciated: end.fullyDepreciated };
    });
    const sum = (k: 'cost' | 'charge' | 'closingAccumulated' | 'bookValue') => fromCents(rows.reduce((t, r) => t + toCents(r[k] ?? 0), 0));
    return { from: q.from, to: q.to, truncated: assets.length > 5000, withoutLife: without, rows, totals: { cost: sum('cost'), charge: sum('charge'), accumulated: sum('closingAccumulated'), bookValue: sum('bookValue') } };
  }

  async exportDepreciation(scope: DataScope, q: DepreciationReportInput) {
    const r = await this.depreciationReport(scope, q);
    const lines: (string | number | null)[][] = [
      ['Tag', 'Asset', 'Campus', 'Category', 'Status', 'Bought on', 'Disposed on', 'Cost', 'Salvage value', 'Useful life (months)', 'Monthly charge', 'Accumulated at start', `Charge ${q.from} to ${q.to}`, 'Accumulated at end', 'Book value at end'],
      ...r.rows.map((a) => [a.tag, a.name, a.campus.name, a.category, ASSET_STATUS_LABELS[a.status], a.purchasedOn, a.disposedOn, a.cost, a.salvageValue ?? 0, a.usefulLifeMonths, a.monthly, a.openingAccumulated, a.charge, a.closingAccumulated, a.bookValue]),
      ['Total', '', '', '', '', '', '', r.totals.cost, '', '', '', '', r.totals.charge, r.totals.accumulated, r.totals.bookValue],
    ];
    await this.audit.record({ action: 'EXPORT', module: 'inventory', entityType: 'Asset', campusId: q.campusId ?? null, summary: `Exported the depreciation schedule ${q.from} to ${q.to} (${r.rows.length} assets)` });
    return { filename: `depreciation-${q.from}-to-${q.to}.csv`, csv: `\uFEFF${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n` };
  }

  async createAsset(scope: DataScope, input: AssetInput) {
    assertCampus(scope, input.campusId);
    const today = await orgToday(this.prisma, scope.organizationId);
    return this.prisma
      .$transaction(async (tx) => {
        const tag = input.tag?.toUpperCase() ?? (await nextSequenceNumber(tx, scope.organizationId, 'AST', yearOf(today)));
        const a = await tx.asset.create({ data: { organizationId: scope.organizationId, ...input, tag, ...assetDates(input, today) } });
        await this.audit.record({ action: 'CREATE', module: 'inventory', entityType: 'Asset', entityId: a.id, campusId: a.campusId, summary: `Added asset ${a.name} (${a.tag})`, after: a }, tx);
        return present(a);
      })
      .catch(duplicate('Another asset already has this tag.'));
  }

  async updateAsset(scope: DataScope, id: string, input: UpdateAssetInput) {
    const before = await this.prisma.asset.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } } });
    if (!before) throw new NotFoundException('Asset not found.');
    if (before.status === 'DISPOSED') throw new ConflictException('This asset has been disposed of, so its record is closed.');
    const today = await orgToday(this.prisma, scope.organizationId);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.asset.updateMany({ where: { id, status: { not: 'DISPOSED' } }, data: { ...input, ...assetDates(input, today) } });
      if (!count) throw new ConflictException('This asset has been disposed of, so its record is closed.');
      const a = await tx.asset.findUniqueOrThrow({ where: { id } });
      await this.audit.record({ action: 'UPDATE', module: 'inventory', entityType: 'Asset', entityId: id, campusId: a.campusId, summary: `Updated asset ${a.name} (${a.tag})`, before, after: a }, tx);
      return present(a);
    });
  }

  private log(tx: Db, action: 'CREATE' | 'UPDATE' | 'APPROVE' | 'REJECT' | 'CANCEL', o: Order, summary: string) {
    return this.audit.record({ action, module: 'inventory', entityType: 'PurchaseOrder', entityId: o.id, campusId: o.campusId, summary }, tx);
  }
  private async findItem(scope: DataScope, id: string) {
    const i = await this.prisma.stockItem.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } } });
    if (!i) throw new NotFoundException('Item not found.');
    return i;
  }
  private async findOrder(db: Db, scope: DataScope, id: string): Promise<Order> {
    const o = await db.purchaseOrder.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: campusesIn(scope) } }, select: ORDER_SELECT });
    if (!o) throw new NotFoundException('Purchase order not found.');
    return o;
  }
}

/** Not billed yet, or the earlier bill was rejected, withdrawn or reversed. */
const billable = (o: Order) => !o.expense || ['REJECTED', 'CANCELLED', 'REVERSED'].includes(o.expense.status);
function assetDates(a: { status: string; purchasedOn?: string | null; warrantyUntil?: string | null; disposedOn?: string | null }, today: string) {
  const disposedOn = a.status === 'DISPOSED' ? (a.disposedOn ?? today) : null;
  if (disposedOn && disposedOn > today) throw new BadRequestException('The disposal date cannot be in the future.');
  if (disposedOn && a.purchasedOn && disposedOn < a.purchasedOn) throw new BadRequestException('The asset cannot leave before it was bought.');
  return { purchasedOn: a.purchasedOn ? toDateOnly(a.purchasedOn) : null, warrantyUntil: a.warrantyUntil ? toDateOnly(a.warrantyUntil) : null, disposedOn: disposedOn ? toDateOnly(disposedOn) : null };
}

/** The asset's depreciation inputs, or null when it has no useful life (or cost or purchase date). */
export function depreciable(a: { cost: Prisma.Decimal | null; salvageValue: Prisma.Decimal | null; usefulLifeMonths: number | null; purchasedOn: Date | null; disposedOn: Date | null }): DepreciableAsset | null {
  if (a.usefulLifeMonths == null || a.cost == null || !a.purchasedOn) return null;
  return { cost: Number(a.cost), salvageValue: Number(a.salvageValue ?? 0), usefulLifeMonths: a.usefulLifeMonths, startDate: fromDateOnly(a.purchasedOn), disposedOn: a.disposedOn ? fromDateOnly(a.disposedOn) : null };
}
