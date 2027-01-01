'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookCheck } from 'lucide-react';
import {
  DEPRECIATION_RUN_STATUS_LABELS,
  PERIOD_PATTERN,
  periodLabel,
  type DepreciationRunStatus,
} from '@school/shared';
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
import { Input, NativeSelect, Textarea } from '@school/ui/form-controls';
import { useCampusesWith, useCanAt } from '@/features/admissions/dialogs';
import { Money, todayLocal } from '@/features/fees/shared';
import { Field, FormDialog, useDialogState, useSave } from '@/features/operations/kit';
import { api, errorText, type Paginated } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { DepreciationPreview, DepreciationRun } from './types';

const STATUS_VARIANT: Record<DepreciationRunStatus, 'success' | 'muted'> = {
  POSTED: 'success',
  REVERSED: 'muted',
};

/** The month before today's, as `YYYY-MM`. */
function lastMonth(today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Shows a month's charge per asset, then posts it: one journal per campus. */
function PostDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { allowed } = useCampusesWith('finance:create');
  const [v, set] = useDialogState(open, () => ({
    month: lastMonth(todayLocal()),
    campusId: allowed.length === 1 ? allowed[0]!.id : '',
  }));
  const body = { month: v.month, ...(v.campusId ? { campusId: v.campusId } : {}) };
  const valid = PERIOD_PATTERN.test(v.month);
  const preview = useQuery({
    queryKey: ['inventory', 'depreciation-preview', body],
    queryFn: () =>
      api.post<DepreciationPreview>('/inventory/assets/depreciation/runs/preview', body),
    enabled: open && valid,
    retry: false,
  });
  const { busy, save } = useSave('inventory', 'finance');
  const p = preview.data;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Post depreciation to the books"
      description="Debits depreciation and credits accumulated depreciation with the month’s straight-line charge, one journal per campus. A posted month can only be corrected by reversing it."
      submitLabel={p && p.total > 0 ? 'Post' : 'Nothing to post'}
      busy={busy}
      disabled={!p || p.total <= 0 || preview.isFetching}
      onSubmit={() =>
        save(
          () => api.post('/inventory/assets/depreciation/runs', body),
          `Depreciation for ${periodLabel(v.month)} posted`,
          'Could not post the depreciation.',
        )
      }
    >
      <Field id="dp-month" label="Month">
        <Input
          id="dp-month"
          type="month"
          value={v.month}
          onChange={(e) => set({ month: e.target.value })}
        />
      </Field>
      {allowed.length > 1 && (
        <Field id="dp-campus" label="Campus">
          <NativeSelect
            id="dp-campus"
            value={v.campusId}
            onChange={(e) => set({ campusId: e.target.value })}
          >
            <option value="">All my campuses</option>
            {allowed.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <div className="space-y-3 sm:col-span-2">
        {!valid && <Alert variant="warning">Choose a month.</Alert>}
        {preview.isLoading && <Skeleton className="h-32" />}
        {preview.error && (
          <Alert variant="destructive">
            {errorText(preview.error, 'Could not work out the depreciation.')}
          </Alert>
        )}
        {p && (
          <>
            {p.withoutLife > 0 && (
              <p className="text-xs text-muted-foreground">
                {p.withoutLife} {p.withoutLife === 1 ? 'asset has' : 'assets have'} no useful life
                and {p.withoutLife === 1 ? 'is' : 'are'} left out.
              </p>
            )}
            {p.campuses.map((c) => (
              <div key={c.campus.id} className="space-y-1">
                <p className="text-sm font-medium">
                  {c.campus.name}
                  {c.posted && (
                    <Badge variant="muted" className="ml-2">
                      Already posted as {c.posted.journal.number}
                    </Badge>
                  )}
                </p>
                {c.rows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No asset has depreciation to charge this month.
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Asset</TableHead>
                        <TableHead className="text-right">Charge</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {c.rows.map((r) => (
                        <TableRow key={r.asset.id}>
                          <TableCell>
                            {r.asset.name}{' '}
                            <span className="text-xs text-muted-foreground">{r.asset.tag}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            <Money value={r.amount} />
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="font-semibold">
                        <TableCell>Total</TableCell>
                        <TableCell className="text-right tabular-nums">
                          <Money value={c.total} />
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                )}
              </div>
            ))}
            <p className="text-sm font-medium">
              To post on {formatDate(p.to)}: <Money value={p.total} />
            </p>
          </>
        )}
      </div>
    </FormDialog>
  );
}

function ReverseDialog({
  run,
  onOpenChange,
}: {
  run: DepreciationRun | null;
  onOpenChange: (o: boolean) => void;
}) {
  const [v, set] = useDialogState(run, () => ({ entryDate: todayLocal(), reason: '' }));
  const { busy, save } = useSave('inventory', 'finance');
  return (
    <FormDialog
      open={run !== null}
      onOpenChange={onOpenChange}
      title="Reverse depreciation"
      description={
        run
          ? `Posts the opposite of ${run.journal.number} (${periodLabel(run.month)}, ${run.campus.name}). The month can then be posted again.`
          : undefined
      }
      submitLabel="Reverse"
      destructive
      busy={busy}
      disabled={v.reason.trim().length < 5 || v.entryDate === ''}
      onSubmit={() =>
        save(
          () => api.post(`/inventory/assets/depreciation/runs/${run!.id}/reverse`, v),
          'Depreciation reversed',
          'Could not reverse the depreciation.',
        )
      }
    >
      <Field id="dr-date" label="Reversal date">
        <Input
          id="dr-date"
          type="date"
          min={run?.journal.entryDate}
          value={v.entryDate}
          onChange={(e) => set({ entryDate: e.target.value })}
        />
      </Field>
      <Field id="dr-reason" label="Reason" wide>
        <Textarea
          id="dr-reason"
          maxLength={500}
          value={v.reason}
          onChange={(e) => set({ reason: e.target.value })}
        />
      </Field>
    </FormDialog>
  );
}

/** Months posted to the books, with "Post to books" and reversal for those allowed to. */
export function DepreciationRuns() {
  const { canAny } = useSession();
  const canAt = useCanAt();
  const [posting, setPosting] = useState(false);
  const [reversing, setReversing] = useState<DepreciationRun | null>(null);
  const q = useQuery({
    queryKey: ['inventory', 'depreciation-runs'],
    queryFn: () =>
      api.get<Paginated<DepreciationRun>>('/inventory/assets/depreciation/runs', { pageSize: 50 }),
  });
  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Posted to the books</h2>
          <p className="text-sm text-muted-foreground">
            Each month is posted once per campus; reverse a month to post it again.
          </p>
        </div>
        {canAny('finance:create') && (
          <Button onClick={() => setPosting(true)}>
            <BookCheck /> Post to books
          </Button>
        )}
      </div>
      {q.isLoading && <Skeleton className="h-24" />}
      {q.error && (
        <Alert variant="destructive">
          {errorText(q.error, 'Could not load the posted months.')}
        </Alert>
      )}
      {q.data && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="hidden sm:table-cell">Campus</TableHead>
              <TableHead className="hidden md:table-cell">Journal</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  No depreciation has been posted yet.
                </TableCell>
              </TableRow>
            )}
            {q.data.items.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <p className="font-medium">{periodLabel(r.month)}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.assetCount} {r.assetCount === 1 ? 'asset' : 'assets'} · by{' '}
                    {r.postedBy.firstName} {r.postedBy.lastName}
                  </p>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{r.campus.name}</TableCell>
                <TableCell className="hidden md:table-cell">
                  {r.journal.number} · {formatDate(r.journal.entryDate)}
                  {r.reversalJournal && (
                    <p className="text-xs text-muted-foreground">
                      Reversed by {r.reversalJournal.number} on{' '}
                      {formatDate(r.reversalJournal.entryDate)}
                      {r.reverseReason ? `: ${r.reverseReason}` : ''}
                    </p>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Money value={r.total} />
                </TableCell>
                <TableCell>
                  <Badge variant={STATUS_VARIANT[r.status]}>
                    {DEPRECIATION_RUN_STATUS_LABELS[r.status]}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  {r.status === 'POSTED' && canAt(r.campusId, 'finance:approve') && (
                    <Button size="sm" variant="outline" onClick={() => setReversing(r)}>
                      Reverse
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {q.data && q.data.total > q.data.items.length && (
        <p className="text-xs text-muted-foreground">
          Showing the latest {q.data.items.length} of {q.data.total}.
        </p>
      )}
      <PostDialog open={posting} onOpenChange={setPosting} />
      <ReverseDialog run={reversing} onOpenChange={(o) => !o && setReversing(null)} />
    </section>
  );
}
