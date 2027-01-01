'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { orderValue, PURCHASE_ORDER_STATUS_LABELS, PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge, Skeleton } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { Money, todayLocal, useMoney } from '@/features/fees/shared';
import { CampusField, Field, FormDialog, orNull, useDialogState, useSave } from '@/features/operations/kit';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { WorkflowNotice } from '@/features/workflows/shared';
import type { PurchaseOrder, StockItem, Supplier } from './types';

const VARIANT: Record<PurchaseOrderStatus, 'success' | 'warning' | 'info' | 'muted' | 'destructive'> = {
  PENDING: 'warning',
  APPROVED: 'info',
  REJECTED: 'destructive',
  CANCELLED: 'muted',
  PARTIALLY_RECEIVED: 'info',
  RECEIVED: 'success',
  CLOSED: 'muted',
};
const StatusBadge = ({ status }: { status: PurchaseOrderStatus }) => <Badge variant={VARIANT[status]}>{PURCHASE_ORDER_STATUS_LABELS[status]}</Badge>;

const emptyLine = () => ({ itemId: '', quantity: '', unitPrice: '' });

function OrderDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const money = useMoney();
  const { allowed, preferred } = useCampusesWith('inventory:create');
  const [v, set] = useDialogState(open, () => ({ campusId: preferred, supplierId: '', expectedOn: '', note: '', lines: [emptyLine()] }));
  const campusId = v.campusId || preferred;
  const suppliers = useQuery({ queryKey: ['inventory', 'supplier-options'], queryFn: () => api.get<{ items: Supplier[] }>('/inventory/suppliers', { isActive: 'true', pageSize: 100 }), enabled: open });
  const items = useQuery({ queryKey: ['inventory', 'item-options', campusId], queryFn: () => api.get<{ items: StockItem[] }>('/inventory/items', { campusId, isActive: 'true', pageSize: 100 }), enabled: open && !!campusId });
  const { busy, save } = useSave('inventory');
  const setLine = (i: number, patch: Partial<ReturnType<typeof emptyLine>>) => set({ lines: v.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const numbers = v.lines.map((l) => ({ quantity: Number(l.quantity || 0), unitPrice: Number(l.unitPrice || 0), received: 0 }));
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Request a purchase"
      description="Someone else approves the order before goods can be received."
      submitLabel="Request purchase"
      busy={busy}
      disabled={!v.supplierId || v.lines.some((l) => !l.itemId || !(Number(l.quantity) > 0) || l.unitPrice === '')}
      onSubmit={() =>
        save(
          () =>
            api.post('/inventory/orders', {
              campusId,
              supplierId: v.supplierId,
              expectedOn: orNull(v.expectedOn),
              note: orNull(v.note),
              lines: v.lines.map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice) })),
            }),
          'Purchase requested',
          'Could not request the purchase.',
        )
      }
    >
      <CampusField campuses={allowed} value={campusId} onChange={(id) => set({ campusId: id, lines: [emptyLine()] })} />
      <Field id="po-supplier" label="Supplier">
        <NativeSelect id="po-supplier" value={v.supplierId} onChange={(e) => set({ supplierId: e.target.value })}>
          <option value="">Choose…</option>
          {(suppliers.data?.items ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="po-expected" label="Expected on (optional)">
        <Input id="po-expected" type="date" min={todayLocal()} value={v.expectedOn} onChange={(e) => set({ expectedOn: e.target.value })} />
      </Field>
      <div className="space-y-3 sm:col-span-2">
        {v.lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_2.25rem] items-end gap-2 rounded-md border p-3">
            <div className="col-span-3 grid gap-1">
              <Label htmlFor={`pl-item-${i}`} className="text-xs">
                Item {i + 1}
              </Label>
              <NativeSelect id={`pl-item-${i}`} value={l.itemId} onChange={(e) => setLine(i, { itemId: e.target.value })}>
                <option value="">Choose…</option>
                {(items.data?.items ?? [])
                  .filter((x) => x.id === l.itemId || !v.lines.some((o) => o.itemId === x.id))
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({x.unit})
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`pl-qty-${i}`} className="text-xs">
                Quantity
              </Label>
              <Input id={`pl-qty-${i}`} type="number" min="0" step="0.01" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`pl-price-${i}`} className="text-xs">
                Price each
              </Label>
              <Input id={`pl-price-${i}`} type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} />
            </div>
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove item ${i + 1}`} disabled={v.lines.length === 1} onClick={() => set({ lines: v.lines.filter((_, j) => j !== i) })}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <div className="flex items-center justify-between">
          <Button type="button" size="sm" variant="outline" onClick={() => set({ lines: [...v.lines, emptyLine()] })}>
            <Plus /> Add item
          </Button>
          <p className="text-sm font-medium">Total {money(orderValue(numbers))}</p>
        </div>
      </div>
      <Field id="po-note" label="Note (optional)" wide>
        <Textarea id="po-note" rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

function ReceiveDialog({ order, open, onOpenChange }: { order: PurchaseOrder; open: boolean; onOpenChange: (o: boolean) => void }) {
  const waiting = order.lines.filter((l) => l.received < l.quantity);
  const [v, set] = useDialogState<Record<string, string>>(open, () => Object.fromEntries(waiting.map((l) => [l.id, String(Math.round((l.quantity - l.received) * 100) / 100)])));
  const { busy, save } = useSave('inventory');
  const lines = waiting.map((l) => ({ lineId: l.id, quantity: Number(v[l.id] ?? 0) })).filter((l) => l.quantity > 0);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Receive goods"
      description="Enter what actually arrived. It goes straight into stock."
      submitLabel="Put into stock"
      busy={busy}
      disabled={lines.length === 0}
      onSubmit={() => save(() => api.post(`/inventory/orders/${order.id}/receive`, { lines }), 'Goods received', 'Could not receive the goods.')}
    >
      {waiting.map((l) => (
        <Field key={l.id} id={`rc-${l.id}`} label={`${l.item.name} (${l.item.unit})`}>
          <Input id={`rc-${l.id}`} type="number" min="0" step="0.01" value={v[l.id] ?? ''} onChange={(e) => set({ [l.id]: e.target.value })} />
        </Field>
      ))}
    </FormDialog>
  );
}

function BillDialog({ order, open, onOpenChange }: { order: PurchaseOrder; open: boolean; onOpenChange: (o: boolean) => void }) {
  const money = useMoney();
  const options = useQuery({ queryKey: ['finance', 'expense-options'], queryFn: () => api.get<{ accounts: { id: string; code: string; name: string }[] }>('/expenses/options'), enabled: open });
  const [v, set] = useDialogState(open, () => ({ accountId: '', billReference: '', billDate: todayLocal() }));
  const { busy, save } = useSave('inventory', 'finance');
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Send the supplier’s bill"
      description={`Requests an expense of ${money(order.receivedValue)} to ${order.supplier.name}, for what arrived. Finance then approves and pays it.`}
      submitLabel="Send for approval"
      busy={busy}
      disabled={!v.accountId || !v.billReference.trim() || !v.billDate}
      onSubmit={() => save(() => api.post(`/inventory/orders/${order.id}/bill`, v), 'Bill sent for approval', 'Could not send the bill.')}
    >
      <Field id="bi-account" label="Expense account" wide>
        <NativeSelect id="bi-account" value={v.accountId} onChange={(e) => set({ accountId: e.target.value })}>
          <option value="">Choose…</option>
          {(options.data?.accounts ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} · {a.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="bi-number" label="Bill number">
        <Input id="bi-number" value={v.billReference} onChange={(e) => set({ billReference: e.target.value })} />
      </Field>
      <Field id="bi-date" label="Bill date">
        <Input id="bi-date" type="date" max={todayLocal()} value={v.billDate} onChange={(e) => set({ billDate: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

function OrderPanel({ id, onClose }: { id: string | null; onClose: () => void }) {
  const [step, setStep] = useState<'receive' | 'bill' | 'reject' | null>(null);
  const [reason, setReason] = useState('');
  const { busy, save } = useSave('inventory');
  const q = useQuery({ queryKey: ['inventory', 'order', id], queryFn: () => api.get<PurchaseOrder>(`/inventory/orders/${id}`), enabled: id !== null });
  const o = q.data;
  return (
    <>
      <Dialog open={id !== null} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{o?.number ?? 'Purchase order'}</DialogTitle>
            <DialogDescription>{o ? [o.supplier.name, o.campus.name, o.expectedOn ? `expected ${formatDate(o.expectedOn)}` : null].filter(Boolean).join(' · ') : 'Loading…'}</DialogDescription>
          </DialogHeader>
          {q.isLoading && <Skeleton className="h-40" />}
          {o && (
            <div className="space-y-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={o.status} />
                {o.expense && (
                  <Badge variant="muted">
                    Billed as {o.expense.number} ({o.expense.status.toLowerCase()})
                  </Badge>
                )}
              </div>
              <ul className="divide-y rounded-md border">
                {o.lines.map((l) => (
                  <li key={l.id} className="flex items-start justify-between gap-3 px-3 py-2">
                    <div>
                      <p className="font-medium">{l.item.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {l.received} of {l.quantity} {l.item.unit} received
                      </p>
                    </div>
                    <div className="text-right">
                      <Money value={orderValue([l])} />
                      <p className="text-xs text-muted-foreground">
                        <Money value={l.unitPrice} /> each
                      </p>
                    </div>
                  </li>
                ))}
                <li className="flex justify-between px-3 py-2 font-medium">
                  <span>Total</span>
                  <Money value={o.total} />
                </li>
              </ul>
              <div className="space-y-1 text-muted-foreground">
                <p>
                  Requested by {o.requestedBy.firstName} {o.requestedBy.lastName} on {formatDate(o.createdAt)}
                </p>
                {o.decidedBy && (
                  <p>
                    {o.status === 'REJECTED' ? 'Rejected' : 'Approved'} by {o.decidedBy.firstName} {o.decidedBy.lastName}
                    {o.decisionNote ? `: ${o.decisionNote}` : ''}
                  </p>
                )}
                {o.note && <p>{o.note}</p>}
                <WorkflowNotice workflow={o.workflow} className="text-sm" />
              </div>
              {step === 'reject' && (
                <Field id="po-reason" label="Reason">
                  <Textarea id="po-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                </Field>
              )}
              <div className="flex flex-wrap gap-2">
                {o.canDecide && step !== 'reject' && (
                  <>
                    <Button loading={busy} onClick={() => void save(() => api.post(`/inventory/orders/${o.id}/decision`, { decision: 'APPROVED' }), 'Purchase approved')}>
                      Approve
                    </Button>
                    <Button variant="outline" onClick={() => setStep('reject')}>
                      Reject
                    </Button>
                  </>
                )}
                {o.canDecide && step === 'reject' && (
                  <>
                    <Button
                      variant="destructive"
                      loading={busy}
                      disabled={reason.trim().length < 5}
                      onClick={() =>
                        void save(() => api.post(`/inventory/orders/${o.id}/decision`, { decision: 'REJECTED', note: reason }), 'Purchase rejected').then((ok) => {
                          if (ok) {
                            setStep(null);
                            setReason('');
                          }
                        })
                      }
                    >
                      Reject purchase
                    </Button>
                    <Button variant="outline" onClick={() => setStep(null)}>
                      Back
                    </Button>
                  </>
                )}
                {o.canReceive && <Button onClick={() => setStep('receive')}>Receive goods</Button>}
                {o.canBill && <Button onClick={() => setStep('bill')}>Send bill</Button>}
                {o.canClose && (
                  <Button variant="outline" loading={busy} onClick={() => void save(() => api.post(`/inventory/orders/${o.id}/close`, {}), 'Order closed')}>
                    Close, the rest won’t come
                  </Button>
                )}
                {o.canCancel && (
                  <Button variant="ghost" loading={busy} onClick={() => void save(() => api.post(`/inventory/orders/${o.id}/cancel`, {}), 'Order cancelled')}>
                    Cancel order
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {o && <ReceiveDialog order={o} open={step === 'receive'} onOpenChange={(open) => !open && setStep(null)} />}
      {o && <BillDialog order={o} open={step === 'bill'} onOpenChange={(open) => !open && setStep(null)} />}
    </>
  );
}

export function OrdersTab() {
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const columns = useMemo<AppColumnDef<PurchaseOrder>[]>(
    () => [
      {
        id: 'number',
        header: 'Order',
        meta: { sortField: 'number' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.number}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.supplier.name}</p>
          </div>
        ),
      },
      { id: 'items', header: 'Items', meta: { className: 'hidden max-w-xs md:table-cell' }, cell: (c) => <span className="line-clamp-2 text-sm">{c.row.original.lines.map((l) => l.item.name).join(', ')}</span> },
      { id: 'total', header: 'Total', meta: { className: 'text-right', sortField: 'total' }, cell: (c) => <Money value={c.row.original.total} /> },
      {
        id: 'status',
        header: 'Status',
        cell: (c) => (
          <div className="space-y-0.5">
            <StatusBadge status={c.row.original.status} />
            {c.row.original.workflow?.status === 'PENDING' && <WorkflowNotice workflow={c.row.original.workflow} />}
          </div>
        ),
      },
    ],
    [],
  );
  return (
    <div className="space-y-3">
      {canAny('inventory:create') && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen(true)}>
            <Plus /> Request purchase
          </Button>
        </div>
      )}
      <DataTable
        endpoint="/inventory/orders"
        queryKey={['inventory', 'orders']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Order, supplier or item…"
        emptyTitle="No purchase orders"
        emptyDescription="Add a supplier and stock items, then request a purchase."
        onRowClick={(o) => setViewing(o.id)}
        toolbar={
          <NativeSelect aria-label="Order status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
            <option value="">All statuses</option>
            {PURCHASE_ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {PURCHASE_ORDER_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <OrderDialog open={open} onOpenChange={setOpen} />
      <OrderPanel id={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
