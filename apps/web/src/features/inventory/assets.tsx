'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Barcode, Pencil, Plus, ScanBarcode } from 'lucide-react';
import { toast } from 'sonner';
import { ASSET_STATUS_LABELS, ASSET_STATUSES, type AssetStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Checkbox, Input, NativeSelect } from '@school/ui/form-controls';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { Money, todayLocal } from '@/features/fees/shared';
import { onScanKey } from '@/features/operations/labels';
import { AssetPanel } from './depreciation';
import { CampusField, Field, FormDialog, numOrNull, orNull, useDialogState, useSave } from '@/features/operations/kit';
import { api, errorText } from '@/lib/api';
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
    life: asset?.usefulLifeMonths == null ? '' : String(asset.usefulLifeMonths % 12 === 0 ? asset.usefulLifeMonths / 12 : asset.usefulLifeMonths),
    lifeUnit: asset?.usefulLifeMonths != null && asset.usefulLifeMonths % 12 !== 0 ? 'months' : 'years',
    salvageValue: asset?.salvageValue == null ? '' : String(asset.salvageValue),
    disposedOn: todayLocal(),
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
      usefulLifeMonths: v.life.trim() === '' ? null : Math.round(Number(v.life) * (v.lifeUnit === 'years' ? 12 : 1)),
      salvageValue: numOrNull(v.salvageValue),
      disposedOn: v.status === 'DISPOSED' ? orNull(v.disposedOn) : null,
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
      <Field id="as-life" label="Useful life (optional)">
        <div className="flex gap-2">
          <Input id="as-life" type="number" min="1" step="1" value={v.life} onChange={(e) => set({ life: e.target.value })} />
          <NativeSelect aria-label="Useful life unit" className="w-28" value={v.lifeUnit} onChange={(e) => set({ lifeUnit: e.target.value === 'months' ? 'months' : 'years' })}>
            <option value="years">Years</option>
            <option value="months">Months</option>
          </NativeSelect>
        </div>
      </Field>
      <Field id="as-salvage" label="Salvage value (optional)">
        <Input id="as-salvage" type="number" min="0" step="0.01" value={v.salvageValue} onChange={(e) => set({ salvageValue: e.target.value })} />
      </Field>
      {v.life.trim() !== '' && <p className="text-xs text-muted-foreground sm:col-span-2">Depreciated in equal monthly amounts from the purchase date down to the salvage value. Needs the cost and purchase date.</p>}
      {v.status === 'DISPOSED' && (
        <Field id="as-disposed" label="Disposed of on">
          <Input id="as-disposed" type="date" max={todayLocal()} value={v.disposedOn} onChange={(e) => set({ disposedOn: e.target.value })} />
        </Field>
      )}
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
  const [viewing, setViewing] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const scanRef = useRef<HTMLInputElement>(null);
  /** Scan (or type) a tag and press Enter to open the asset. */
  const lookUp = async (tag: string) => {
    try {
      const found = await api.get<{ items: Asset[] }>('/inventory/assets', { tag, pageSize: 1 });
      if (found.items[0]) setViewing(found.items[0].id);
      else toast.error(`No asset has the tag ${tag.toUpperCase()}.`);
      if (scanRef.current) scanRef.current.value = '';
    } catch (e) {
      toast.error(errorText(e, 'Could not look up the tag.'));
    }
  };
  const columns = useMemo<AppColumnDef<Asset>[]>(
    () => [
      {
        id: 'pick',
        header: '',
        cell: (c) => (
          <div onClick={(e) => e.stopPropagation()}>
            <Checkbox
              aria-label={`Label for ${c.row.original.tag}`}
              checked={chosen.has(c.row.original.id)}
              onCheckedChange={(on) =>
                setChosen((old) => {
                  const next = new Set(old);
                  if (on === true) next.add(c.row.original.id);
                  else next.delete(c.row.original.id);
                  return next;
                })
              }
            />
          </div>
        ),
      },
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
      { id: 'book', header: 'Book value', meta: { className: 'hidden text-right lg:table-cell' }, cell: (c) => (c.row.original.depreciation ? <Money value={c.row.original.depreciation.bookValue} /> : '—') },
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
                onClick={(e) => {
                  e.stopPropagation();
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
    [canAny, chosen],
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="relative w-full sm:w-64">
          <ScanBarcode className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input ref={scanRef} aria-label="Find by tag" placeholder="Scan or type a tag" className="pl-8" autoComplete="off" onKeyDown={onScanKey((tag) => void lookUp(tag))} />
        </div>
        {chosen.size > 0 && (
          <Button variant="outline" asChild>
            <Link href={`/inventory/labels?ids=${[...chosen].join(',')}`}>
              <Barcode /> Print {chosen.size} {chosen.size === 1 ? 'label' : 'labels'}
            </Link>
          </Button>
        )}
        {canAny('inventory:create') && (
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add asset
          </Button>
        )}
      </div>
      <DataTable
        endpoint="/inventory/assets"
        queryKey={['inventory', 'assets']}
        columns={columns}
        params={{ status: status || undefined }}
        onRowClick={(a) => setViewing(a.id)}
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
      <AssetPanel
        id={viewing}
        onClose={() => setViewing(null)}
        onEdit={
          canAny('inventory:edit')
            ? (a) => {
                setViewing(null);
                setEditing(a);
                setOpen(true);
              }
            : undefined
        }
      />
    </div>
  );
}
