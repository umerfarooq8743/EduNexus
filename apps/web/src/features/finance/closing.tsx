'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Input, Textarea } from '@school/ui/form-controls';
import { EmptyState } from '@/components/page-header';
import { Money, todayLocal } from '@/features/fees/shared';
import type { BookClosings, ClosingPreview } from '@/features/fees/types';
import { Field, FormDialog, useDialogState, useSave } from '@/features/operations/kit';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

const name = (p: { firstName: string; lastName: string } | null) => (p ? `${p.firstName} ${p.lastName}` : '');

function CloseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { busy, save } = useSave('finance');
  const [v, set] = useDialogState(open, () => ({ throughDate: '' }));
  const preview = useQuery({ queryKey: ['finance', 'closing-preview', v.throughDate], queryFn: () => api.get<ClosingPreview>('/finance/closings/preview', v), enabled: open && !!v.throughDate, retry: false });
  const ready = !!v.throughDate && preview.isSuccess;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Close the books"
      description="Moves the year’s surplus or loss to equity for every campus. After this, nothing can be posted on or before the closing date, so finish expenses, payroll and corrections first."
      submitLabel="Close the books"
      busy={busy}
      disabled={!ready}
      onSubmit={() => save(() => api.post('/finance/closings', v), 'Books closed', 'Could not close the books.')}
    >
      <Field id="cb-date" label="Close through" wide>
        <Input id="cb-date" type="date" max={todayLocal()} value={v.throughDate} onChange={(e) => set({ throughDate: e.target.value })} />
      </Field>
      <div className="sm:col-span-2">
        {preview.isFetching && <Skeleton className="h-16" />}
        {!preview.isFetching && preview.error && <Alert variant="destructive">{preview.error.message}</Alert>}
        {!preview.isFetching && ready && (
          <div className="rounded-md border p-3 text-sm">
            {preview.data.campuses.map((c) => (
              <div key={c.campus ?? ''} className="flex justify-between gap-4 py-0.5">
                <span>{c.campus ?? 'No campus'}</span>
                <Money value={c.net} />
              </div>
            ))}
            <div className="mt-1 flex justify-between gap-4 border-t pt-2 font-semibold">
              <span>{preview.data.net < 0 ? 'Loss moved to equity' : 'Surplus moved to equity'}</span>
              <Money value={preview.data.net} />
            </div>
          </div>
        )}
      </div>
    </FormDialog>
  );
}

function ReopenDialog({ closing, onClose }: { closing: BookClosings['items'][number] | null; onClose: () => void }) {
  const { busy, save } = useSave('finance');
  const [v, set] = useDialogState(closing?.id ?? false, () => ({ reason: '' }));
  return (
    <FormDialog
      open={closing !== null}
      onOpenChange={(o) => !o && onClose()}
      title="Reopen the books?"
      description={`Postings up to ${closing ? formatDate(closing.throughDate) : ''} are allowed again, and the closing journals are reversed. Close the books again when the corrections are done.`}
      submitLabel="Reopen"
      destructive
      busy={busy}
      disabled={v.reason.trim().length < 5}
      onSubmit={() => save(() => api.post(`/finance/closings/${closing!.id}/reopen`, { reason: v.reason.trim() }), 'Books reopened', 'Could not reopen the books.')}
    >
      <Field id="rb-reason" label="Reason" wide>
        <Textarea id="rb-reason" rows={2} value={v.reason} onChange={(e) => set({ reason: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

export function ClosingTab() {
  const q = useQuery({ queryKey: ['finance', 'closings'], queryFn: () => api.get<BookClosings>('/finance/closings') });
  const [closing, setClosing] = useState(false);
  const [reopening, setReopening] = useState<BookClosings['items'][number] | null>(null);
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <Alert variant="destructive">{q.error?.message}</Alert>;
  const { closedThrough, canClose, items } = q.data;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">{closedThrough ? `The books are closed through ${formatDate(closedThrough)}.` : 'The books have not been closed yet.'}</p>
        {canClose && (
          <Button onClick={() => setClosing(true)}>
            <Lock /> Close the books
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <EmptyState icon={Lock} title="No closings" description="At the end of the financial year, close the books to keep its figures from changing." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Closed through</TableHead>
                  <TableHead className="text-right">Moved to equity</TableHead>
                  <TableHead className="hidden md:table-cell">By</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{formatDate(c.throughDate)}</TableCell>
                    <TableCell className="text-right">
                      <Money value={c.netSurplus} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{name(c.closedBy)}</TableCell>
                    <TableCell className="whitespace-normal">
                      <Badge variant={c.reopenedAt ? 'muted' : 'success'}>{c.reopenedAt ? 'Reopened' : 'Closed'}</Badge>
                      {c.reopenedAt && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {name(c.reopenedBy)}: {c.reopenReason}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {canClose && c.isLatest && (
                        <Button size="sm" variant="ghost" onClick={() => setReopening(c)}>
                          <LockOpen /> Reopen
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <CloseDialog open={closing} onOpenChange={setClosing} />
      <ReopenDialog closing={reopening} onClose={() => setReopening(null)} />
    </div>
  );
}
