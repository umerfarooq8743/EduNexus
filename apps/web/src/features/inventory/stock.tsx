'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownUp, Pencil, Plus } from 'lucide-react';
import { STOCK_MOVEMENT_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge, Skeleton } from '@school/ui/display';
import { Input, Label, NativeSelect, Switch } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { CampusField, Field, FormDialog, orNull, useDialogState, useSave } from '@/features/operations/kit';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { StockItem, StockMovement, Supplier } from './types';

function ItemDialog({ item, open, onOpenChange }: { item: StockItem | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { allowed, preferred } = useCampusesWith('inventory:create');
  const [v, set] = useDialogState(open, () => ({
    campusId: preferred,
    name: item?.name ?? '',
    code: item?.code ?? '',
    category: item?.category ?? '',
    unit: item?.unit ?? 'piece',
    location: item?.location ?? '',
    reorderLevel: String(item?.reorderLevel ?? 0),
    openingQuantity: '0',
    isActive: item?.isActive ?? true,
  }));
  const { busy, save } = useSave('inventory');
  const submit = () => {
    const body = { name: v.name, code: v.code, category: orNull(v.category), unit: v.unit, location: orNull(v.location), reorderLevel: Number(v.reorderLevel || 0) };
    return item
      ? save(() => api.put(`/inventory/items/${item.id}`, { ...body, isActive: v.isActive }), 'Item updated')
      : save(() => api.post('/inventory/items', { ...body, campusId: v.campusId || preferred, openingQuantity: Number(v.openingQuantity || 0) }), 'Item added');
  };
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={item ? 'Edit item' : 'Add a stock item'} busy={busy} disabled={!v.name.trim() || !v.code.trim() || !v.unit.trim()} onSubmit={submit}>
      {!item && <CampusField campuses={allowed} value={v.campusId || preferred} onChange={(campusId) => set({ campusId })} />}
      <Field id="it-name" label="Name">
        <Input id="it-name" value={v.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field id="it-code" label="Code">
        <Input id="it-code" value={v.code} onChange={(e) => set({ code: e.target.value })} />
      </Field>
      <Field id="it-unit" label="Unit">
        <Input id="it-unit" value={v.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="piece, box, kg" />
      </Field>
      <Field id="it-reorder" label="Warn when stock falls to">
        <Input id="it-reorder" type="number" min="0" step="0.01" value={v.reorderLevel} onChange={(e) => set({ reorderLevel: e.target.value })} />
      </Field>
      <Field id="it-category" label="Category (optional)">
        <Input id="it-category" value={v.category} onChange={(e) => set({ category: e.target.value })} />
      </Field>
      <Field id="it-location" label="Kept in (optional)">
        <Input id="it-location" value={v.location} onChange={(e) => set({ location: e.target.value })} />
      </Field>
      {item ? (
        <div className="flex items-center gap-2">
          <Switch id="it-active" checked={v.isActive} onCheckedChange={(isActive) => set({ isActive })} />
          <Label htmlFor="it-active">Active</Label>
        </div>
      ) : (
        <Field id="it-opening" label="In stock now">
          <Input id="it-opening" type="number" min="0" step="0.01" value={v.openingQuantity} onChange={(e) => set({ openingQuantity: e.target.value })} />
        </Field>
      )}
    </FormDialog>
  );
}

const KINDS = [
  { value: 'ISSUE', label: 'Issue to someone', quantity: 'Quantity', note: 'Issued to', done: 'Stock issued' },
  { value: 'RETURN', label: 'Take back', quantity: 'Quantity', note: 'Returned by', done: 'Stock taken back' },
  { value: 'ADJUST', label: 'Correct the count', quantity: 'Counted quantity', note: 'Reason', done: 'Stock corrected' },
] as const;

function MoveDialog({ item, onClose }: { item: StockItem | null; onClose: () => void }) {
  const [v, set] = useDialogState(item, () => ({ type: 'ISSUE', quantity: '', note: '' }));
  const kind = KINDS.find((k) => k.value === v.type) ?? KINDS[0];
  const { busy, save } = useSave('inventory');
  const ready = v.quantity !== '' && (kind.value === 'ADJUST' ? v.note.trim().length >= 5 : Number(v.quantity) > 0 && v.note.trim() !== '');
  return (
    <FormDialog
      open={item !== null}
      onOpenChange={(o) => !o && onClose()}
      title={item?.name ?? ''}
      description={item ? `${item.quantity} ${item.unit} in stock` : ''}
      busy={busy}
      disabled={!ready}
      onSubmit={() => save(() => api.post(`/inventory/items/${item!.id}/movements`, { type: kind.value, note: v.note, [kind.value === 'ADJUST' ? 'counted' : 'quantity']: Number(v.quantity) }), kind.done, 'Could not change the stock.')}
    >
      <Field id="mv-type" label="What happened">
        <NativeSelect id="mv-type" value={kind.value} onChange={(e) => set({ type: e.target.value })}>
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="mv-quantity" label={kind.quantity}>
        <Input id="mv-quantity" type="number" min="0" step="0.01" value={v.quantity} onChange={(e) => set({ quantity: e.target.value })} />
      </Field>
      <Field id="mv-note" label={kind.note} wide>
        <Input id="mv-note" value={v.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

function HistoryDialog({ item, onClose }: { item: StockItem | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['inventory', 'movements', item?.id], queryFn: () => api.get<{ items: StockMovement[]; total: number }>(`/inventory/items/${item!.id}/movements`, { pageSize: 50 }), enabled: item !== null });
  return (
    <Dialog open={item !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{item?.name}</DialogTitle>
          <DialogDescription>{item ? [`${item.quantity} ${item.unit} in stock`, item.code, item.category, item.location, item.campus.name].filter(Boolean).join(' · ') : ''}</DialogDescription>
        </DialogHeader>
        {q.isLoading && <Skeleton className="h-32" />}
        {q.data?.items.length === 0 && <p className="text-sm text-muted-foreground">No stock has moved yet.</p>}
        <ul className="divide-y text-sm">
          {q.data?.items.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p>
                  <span className="font-medium">{STOCK_MOVEMENT_LABELS[m.type]}</span> · <span className="break-words">{m.note}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(m.createdAt)} · {m.createdBy.firstName} {m.createdBy.lastName}
                </p>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <p className="font-medium">
                  {m.quantity > 0 ? '+' : '−'}
                  {Math.abs(m.quantity)}
                </p>
                <p className="text-xs text-muted-foreground">{m.balanceAfter} left</p>
              </div>
            </li>
          ))}
        </ul>
        {q.data && q.data.total > q.data.items.length && <p className="text-xs text-muted-foreground">Showing the latest {q.data.items.length} of {q.data.total}.</p>}
      </DialogContent>
    </Dialog>
  );
}

export function StockTab() {
  const { canAny } = useSession();
  const [low, setLow] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<StockItem | null>(null);
  const [moving, setMoving] = useState<StockItem | null>(null);
  const [viewing, setViewing] = useState<StockItem | null>(null);
  const canEdit = canAny('inventory:edit');
  const columns = useMemo<AppColumnDef<StockItem>[]>(
    () => [
      {
        id: 'name',
        header: 'Item',
        meta: { sortField: 'name' },
        cell: (c) => (
          <div>
            <button type="button" className="text-left font-medium hover:underline" onClick={() => setViewing(c.row.original)}>
              {c.row.original.name}
            </button>
            <p className="text-xs text-muted-foreground">{c.row.original.code}</p>
          </div>
        ),
      },
      { id: 'category', header: 'Category', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.category ?? '—' },
      { id: 'location', header: 'Kept in', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.location ?? '—' },
      {
        id: 'quantity',
        header: 'In stock',
        meta: { className: 'text-right', sortField: 'quantity' },
        cell: (c) => (
          <div className="space-y-1">
            <p className="tabular-nums">
              {c.row.original.quantity} {c.row.original.unit}
            </p>
            {c.row.original.isLow && <Badge variant="warning">Low</Badge>}
            {!c.row.original.isActive && <Badge variant="muted">Inactive</Badge>}
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canEdit && (
            <div className="flex flex-wrap justify-end gap-1">
              <Button size="sm" variant="outline" aria-label={`Move ${c.row.original.name}`} onClick={() => setMoving(c.row.original)}>
                <ArrowDownUp /> <span className="hidden sm:inline">Move</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Edit ${c.row.original.name}`}
                onClick={() => {
                  setEditing(c.row.original);
                  setOpen(true);
                }}
              >
                <Pencil />
              </Button>
            </div>
          ),
      },
    ],
    [canEdit],
  );
  return (
    <div className="space-y-3">
      {canAny('inventory:create') && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add item
          </Button>
        </div>
      )}
      <DataTable
        endpoint="/inventory/items"
        queryKey={['inventory', 'items']}
        columns={columns}
        params={{ low: low ? 'true' : undefined }}
        searchPlaceholder="Name, code or place…"
        emptyTitle="No stock items"
        emptyDescription="Add the things you keep in the store."
        toolbar={
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={low} onCheckedChange={setLow} aria-label="Only low stock" /> Low stock
          </label>
        }
      />
      <ItemDialog item={editing} open={open} onOpenChange={setOpen} />
      <MoveDialog item={moving} onClose={() => setMoving(null)} />
      <HistoryDialog item={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

// ── Suppliers ────────────────────────────────────────────────────────────────

function SupplierDialog({ supplier, open, onOpenChange }: { supplier: Supplier | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [v, set] = useDialogState(open, () => ({
    name: supplier?.name ?? '',
    contactPerson: supplier?.contactPerson ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    isActive: supplier?.isActive ?? true,
  }));
  const { busy, save } = useSave('inventory');
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={supplier ? 'Edit supplier' : 'Add a supplier'}
      description="Suppliers are shared by all campuses."
      busy={busy}
      disabled={!v.name.trim()}
      onSubmit={() => save(() => (supplier ? api.put(`/inventory/suppliers/${supplier.id}`, v) : api.post('/inventory/suppliers', v)), supplier ? 'Supplier updated' : 'Supplier added')}
    >
      <Field id="sp-name" label="Name" wide>
        <Input id="sp-name" value={v.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field id="sp-contact" label="Contact person (optional)">
        <Input id="sp-contact" value={v.contactPerson} onChange={(e) => set({ contactPerson: e.target.value })} />
      </Field>
      <Field id="sp-phone" label="Phone (optional)">
        <Input id="sp-phone" type="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} />
      </Field>
      <Field id="sp-email" label="Email (optional)">
        <Input id="sp-email" type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} />
      </Field>
      <Field id="sp-address" label="Address (optional)">
        <Input id="sp-address" value={v.address} onChange={(e) => set({ address: e.target.value })} />
      </Field>
      {supplier && (
        <div className="flex items-center gap-2">
          <Switch id="sp-active" checked={v.isActive} onCheckedChange={(isActive) => set({ isActive })} />
          <Label htmlFor="sp-active">Active</Label>
        </div>
      )}
    </FormDialog>
  );
}

export function SuppliersTab() {
  const { canAny } = useSession();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const columns = useMemo<AppColumnDef<Supplier>[]>(
    () => [
      {
        id: 'name',
        header: 'Supplier',
        meta: { sortField: 'name' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.name}</p>
            {!c.row.original.isActive && <Badge variant="muted">Inactive</Badge>}
          </div>
        ),
      },
      {
        id: 'contact',
        header: 'Contact',
        cell: (c) => (
          <div>
            <p>{c.row.original.contactPerson ?? c.row.original.phone ?? '—'}</p>
            {c.row.original.contactPerson && <p className="text-xs text-muted-foreground">{c.row.original.phone}</p>}
          </div>
        ),
      },
      { id: 'address', header: 'Address', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.address ?? '—' },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canAny('inventory:edit') && (
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Edit ${c.row.original.name}`}
                onClick={() => {
                  setEditing(c.row.original);
                  setOpen(true);
                }}
              >
                <Pencil />
              </Button>
            </div>
          ),
      },
    ],
    [canAny],
  );
  return (
    <div className="space-y-3">
      {canAny('inventory:create') && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add supplier
          </Button>
        </div>
      )}
      <DataTable endpoint="/inventory/suppliers" queryKey={['inventory', 'suppliers']} columns={columns} searchPlaceholder="Name or phone…" emptyTitle="No suppliers" />
      <SupplierDialog supplier={editing} open={open} onOpenChange={setOpen} />
    </div>
  );
}
