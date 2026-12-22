'use client';

import { useMemo, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { ASSET_STATUS_LABELS, ASSET_STATUSES, type AssetStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Input, NativeSelect } from '@school/ui/form-controls';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { Money } from '@/features/fees/shared';
import { CampusField, Field, FormDialog, numOrNull, orNull, useDialogState, useSave } from '@/features/operations/kit';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Asset } from './types';

const VARIANT: Record<AssetStatus, 'success' | 'warning' | 'info' | 'muted'> = { IN_STORE: 'info', IN_USE: 'success', UNDER_REPAIR: 'warning', DISPOSED: 'muted' };

function AssetDialog({ asset, open, onOpenChange }: { asset: Asset | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { allowed, preferred } = useCampusesWith('inventory:create');
  const [v, set] = useDialogState(open, () => ({
    campusId: preferred,
    tag: '',
    name: asset?.name ?? '',
    category: asset?.category ?? '',
    serialNumber: asset?.serialNumber ?? '',
    status: asset?.status ?? 'IN_STORE',
    location: asset?.location ?? '',
    heldBy: asset?.heldBy ?? '',
    purchasedOn: asset?.purchasedOn ?? '',
    cost: asset?.cost == null ? '' : String(asset.cost),
    warrantyUntil: asset?.warrantyUntil ?? '',
    note: asset?.note ?? '',
  }));
  const { busy, save } = useSave('inventory');
  const submit = () => {
    const body = {
      name: v.name,
      category: orNull(v.category),
      serialNumber: orNull(v.serialNumber),
      status: v.status,
      location: orNull(v.location),
      heldBy: orNull(v.heldBy),
      purchasedOn: orNull(v.purchasedOn),
      cost: numOrNull(v.cost),
      warrantyUntil: orNull(v.warrantyUntil),
      note: orNull(v.note),
    };
    return asset ? save(() => api.put(`/inventory/assets/${asset.id}`, body), 'Asset updated') : save(() => api.post('/inventory/assets', { ...body, campusId: v.campusId || preferred, tag: orNull(v.tag) }), 'Asset added');
  };
  const text = (key: 'category' | 'serialNumber' | 'location' | 'heldBy', label: string) => (
    <Field id={`as-${key}`} label={`${label} (optional)`}>
      <Input id={`as-${key}`} value={v[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={asset ? `Edit ${asset.tag}` : 'Add an asset'} busy={busy} disabled={!v.name.trim()} onSubmit={submit}>
      {!asset && <CampusField campuses={allowed} value={v.campusId || preferred} onChange={(campusId) => set({ campusId })} />}
      <Field id="as-name" label="Name" wide={!!asset}>
        <Input id="as-name" value={v.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      {!asset && (
        <Field id="as-tag" label="Tag (created if empty)">
          <Input id="as-tag" value={v.tag} onChange={(e) => set({ tag: e.target.value })} />
        </Field>
      )}
      <Field id="as-status" label="Status">
        <NativeSelect id="as-status" value={v.status} onChange={(e) => set({ status: ASSET_STATUSES.find((s) => s === e.target.value) ?? 'IN_STORE' })}>
          {ASSET_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ASSET_STATUS_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {text('category', 'Category')}
      {text('location', 'Place')}
      {text('heldBy', 'Used by')}
      {text('serialNumber', 'Serial number')}
      <Field id="as-cost" label="Cost (optional)">
        <Input id="as-cost" type="number" min="0" step="0.01" value={v.cost} onChange={(e) => set({ cost: e.target.value })} />
      </Field>
      <Field id="as-bought" label="Bought on (optional)">
        <Input id="as-bought" type="date" value={v.purchasedOn} onChange={(e) => set({ purchasedOn: e.target.value })} />
      </Field>
      <Field id="as-warranty" label="Warranty until (optional)">
        <Input id="as-warranty" type="date" value={v.warrantyUntil} onChange={(e) => set({ warrantyUntil: e.target.value })} />
      </Field>
      <Field id="as-note" label="Note (optional)" wide>
        <Input id="as-note" value={v.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
      {asset && v.status === 'DISPOSED' && <p className="text-sm text-destructive sm:col-span-2">Once disposed of, this record can’t be changed again.</p>}
    </FormDialog>
  );
}

export function AssetsTab() {
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Asset | null>(null);
  const columns = useMemo<AppColumnDef<Asset>[]>(
    () => [
      {
        id: 'name',
        header: 'Asset',
        meta: { sortField: 'name' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.name}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.tag}</p>
          </div>
        ),
      },
      {
        id: 'place',
        header: 'Place',
        meta: { className: 'hidden sm:table-cell' },
        cell: (c) => (
          <div>
            <p>{c.row.original.location ?? '—'}</p>
            {c.row.original.heldBy && <p className="text-xs text-muted-foreground">{c.row.original.heldBy}</p>}
          </div>
        ),
      },
      { id: 'cost', header: 'Cost', meta: { className: 'hidden text-right md:table-cell', sortField: 'cost' }, cell: (c) => (c.row.original.cost == null ? '—' : <Money value={c.row.original.cost} />) },
      { id: 'status', header: 'Status', cell: (c) => <Badge variant={VARIANT[c.row.original.status]}>{ASSET_STATUS_LABELS[c.row.original.status]}</Badge> },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canAny('inventory:edit') &&
          c.row.original.status !== 'DISPOSED' && (
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Edit ${c.row.original.tag}`}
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
            <Plus /> Add asset
          </Button>
        </div>
      )}
      <DataTable
        endpoint="/inventory/assets"
        queryKey={['inventory', 'assets']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Tag, name, place or user…"
        emptyTitle="No assets"
        emptyDescription="Track computers, furniture and machines here."
        toolbar={
          <NativeSelect aria-label="Asset status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
            <option value="">All statuses</option>
            {ASSET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {ASSET_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <AssetDialog asset={editing} open={open} onOpenChange={setOpen} />
    </div>
  );
}
