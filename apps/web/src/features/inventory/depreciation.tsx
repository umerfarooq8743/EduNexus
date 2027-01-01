'use client';

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { ASSET_STATUS_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
  Badge,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@school/ui/display';
import { Input } from '@school/ui/form-controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@school/ui/overlays';
import { Money, todayLocal } from '@/features/fees/shared';
import { Field } from '@/features/operations/kit';
import { api, downloadFile, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { DepreciationRuns } from './depreciation-posting';
import type { AssetDetail, DepreciationReport } from './types';

export const lifeLabel = (months: number) =>
  months % 12 === 0 ? `${months / 12} ${months === 12 ? 'year' : 'years'}` : `${months} months`;

/** One asset: its details, depreciation today and the year-by-year schedule. */
export function AssetPanel({
  id,
  onClose,
  onEdit,
}: {
  id: string | null;
  onClose: () => void;
  onEdit?: (a: AssetDetail) => void;
}) {
  const q = useQuery({
    queryKey: ['inventory', 'asset', id],
    queryFn: () => api.get<AssetDetail>(`/inventory/assets/${id}`),
    enabled: id !== null,
  });
  const a = q.data;
  return (
    <Dialog open={id !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{a ? `${a.name} · ${a.tag}` : 'Asset'}</DialogTitle>
          <DialogDescription>
            {a
              ? [a.campus.name, a.location, a.heldBy, a.serialNumber && `Serial ${a.serialNumber}`]
                  .filter(Boolean)
                  .join(' · ')
              : 'Loading…'}
          </DialogDescription>
        </DialogHeader>
        {q.isLoading && <Skeleton className="h-40" />}
        {a && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge variant="muted">{ASSET_STATUS_LABELS[a.status]}</Badge>
              {a.purchasedOn && <Badge variant="muted">Bought {formatDate(a.purchasedOn)}</Badge>}
              {a.disposedOn && (
                <Badge variant="muted">Disposed of {formatDate(a.disposedOn)}</Badge>
              )}
              {onEdit && a.status !== 'DISPOSED' && (
                <Button size="sm" variant="outline" className="ml-auto" onClick={() => onEdit(a)}>
                  Edit
                </Button>
              )}
            </div>
            {a.depreciation ? (
              <>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(
                    [
                      ['Cost', <Money key="c" value={a.cost ?? 0} />],
                      ['Salvage value', <Money key="s" value={a.salvageValue ?? 0} />],
                      ['Useful life', lifeLabel(a.usefulLifeMonths!)],
                      ['Monthly charge', <Money key="m" value={a.depreciation.monthly} />],
                      ['Months charged', a.depreciation.months],
                      ['Depreciation so far', <Money key="a" value={a.depreciation.accumulated} />],
                      ['Book value today', <Money key="b" value={a.depreciation.bookValue} />],
                    ] as [string, ReactNode][]
                  ).map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="font-medium tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Year</TableHead>
                      <TableHead className="text-right">Months</TableHead>
                      <TableHead className="text-right">Opening</TableHead>
                      <TableHead className="text-right">Depreciation</TableHead>
                      <TableHead className="text-right">Closing</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {a.schedule.map((r) => (
                      <TableRow key={r.year}>
                        <TableCell>{r.year}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.months}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          <Money value={r.opening} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          <Money value={r.depreciation} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          <Money value={r.closing} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <p className="text-xs text-muted-foreground">
                  Straight line, one month’s charge for each whole month since the purchase date,
                  never below the salvage value and stopping at disposal. Months reach the accounts
                  when they are posted from the Depreciation tab.
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">
                No depreciation: give the asset a cost, a purchase date and a useful life to see its
                book value.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Depreciation charged in a period, by asset, with a CSV export. */
export function DepreciationTab() {
  const { canAny } = useSession();
  const today = todayLocal();
  const [range, setRange] = useState({ from: `${today.slice(0, 4)}-01-01`, to: today });
  const [viewing, setViewing] = useState<string | null>(null);
  const valid = range.from !== '' && range.to !== '' && range.from <= range.to;
  const q = useQuery({
    queryKey: ['inventory', 'depreciation', range],
    queryFn: () => api.get<DepreciationReport>('/inventory/assets/depreciation', range),
    enabled: valid,
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field id="dp-from" label="From">
          <Input
            id="dp-from"
            type="date"
            value={range.from}
            onChange={(e) => setRange({ ...range, from: e.target.value })}
          />
        </Field>
        <Field id="dp-to" label="To">
          <Input
            id="dp-to"
            type="date"
            value={range.to}
            onChange={(e) => setRange({ ...range, to: e.target.value })}
          />
        </Field>
        {canAny('inventory:export') && (
          <Button
            variant="outline"
            disabled={!valid}
            onClick={() =>
              void downloadFile(
                '/inventory/assets/depreciation/export',
                range,
                'depreciation.csv',
              ).catch((e: unknown) => toast.error(errorText(e, 'Could not export the schedule.')))
            }
          >
            <Download /> Export CSV
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Straight-line depreciation from each asset’s cost, salvage value and useful life. This
        report does not change the accounts; months reach the books when they are posted below.
      </p>
      {!valid && <Alert variant="warning">Choose a start date on or before the end date.</Alert>}
      {q.isLoading && <Skeleton className="h-48" />}
      {q.data && (
        <>
          {q.data.withoutLife > 0 && (
            <Alert>
              {q.data.withoutLife}{' '}
              {q.data.withoutLife === 1 ? 'asset in use has' : 'assets in use have'} no useful life,
              so {q.data.withoutLife === 1 ? 'it is' : 'they are'} left out.
            </Alert>
          )}
          {q.data.truncated && (
            <Alert variant="warning">
              Only the first 5,000 assets are shown. Choose one campus at a time.
            </Alert>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Asset</TableHead>
                <TableHead className="hidden text-right md:table-cell">Cost</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Life</TableHead>
                <TableHead className="text-right">Charge in period</TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  Depreciation to date
                </TableHead>
                <TableHead className="text-right">Book value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    No assets were depreciating in this period.
                  </TableCell>
                </TableRow>
              )}
              {q.data.rows.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => setViewing(r.id)}>
                  <TableCell>
                    <p className="font-medium">{r.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {r.tag}
                      {r.disposedOn
                        ? ` · disposed of ${formatDate(r.disposedOn)}`
                        : r.fullyDepreciated
                          ? ' · fully depreciated'
                          : ''}
                    </p>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    <Money value={r.cost} />
                  </TableCell>
                  <TableCell className="hidden text-right lg:table-cell">
                    {lifeLabel(r.usefulLifeMonths)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <Money value={r.charge} />
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    <Money value={r.closingAccumulated} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <Money value={r.bookValue} />
                  </TableCell>
                </TableRow>
              ))}
              {q.data.rows.length > 0 && (
                <TableRow className="font-semibold">
                  <TableCell>Total</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    <Money value={q.data.totals.cost} />
                  </TableCell>
                  <TableCell className="hidden lg:table-cell" />
                  <TableCell className="text-right tabular-nums">
                    <Money value={q.data.totals.charge} />
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    <Money value={q.data.totals.accumulated} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <Money value={q.data.totals.bookValue} />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </>
      )}
      {canAny('finance:view') && <DepreciationRuns />}
      <AssetPanel id={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
