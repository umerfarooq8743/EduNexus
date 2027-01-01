'use client';

import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookUp, Coins, RotateCw, ScanBarcode, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { daysLate } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge, Card, CardContent, Skeleton } from '@school/ui/display';
import { Input, Label, NativeSelect, Switch, Textarea } from '@school/ui/form-controls';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { Money, todayLocal, useMoney } from '@/features/fees/shared';
import { Field, FormDialog, PaymentFields, PersonPicker, newPayment, orNull, paymentReady, useDialogState, useSave, type PickedPerson } from '@/features/operations/kit';
import { onScanKey } from '@/features/operations/labels';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { LibraryLoanRow, LibrarySettings } from './types';

const borrower = (l: LibraryLoanRow) => {
  const p = l.student ?? l.employee!;
  return { name: `${p.firstName} ${p.lastName}`, number: l.student?.admissionNumber ?? l.employee!.employeeNumber };
};

function IssueDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [v, set] = useDialogState<{ accessionNumber: string; kind: 'student' | 'employee'; person: PickedPerson | null; dueDate: string }>(open, () => ({ accessionNumber: '', kind: 'student', person: null, dueDate: '' }));
  const { busy, save } = useSave('library');
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Issue a book"
      description="Scan or type the copy number, then choose who is borrowing it."
      submitLabel="Issue book"
      busy={busy}
      disabled={!v.accessionNumber.trim() || !v.person}
      onSubmit={() =>
        save(
          () => api.post('/library/loans', { accessionNumber: v.accessionNumber, [v.kind === 'student' ? 'studentId' : 'employeeId']: v.person!.id, dueDate: orNull(v.dueDate) }),
          'Book issued',
          'Could not issue the book.',
        )
      }
    >
      <Field id="is-number" label="Copy number">
        <Input
          id="is-number"
          autoFocus
          value={v.accessionNumber}
          onChange={(e) => set({ accessionNumber: e.target.value })}
          // A scanner ends with Enter: move on to the borrower instead of submitting half a form.
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !v.person) {
              e.preventDefault();
              document.getElementById('is-person')?.focus();
            }
          }}
          placeholder="LB-2026-00001"
          autoComplete="off"
        />
      </Field>
      <Field id="is-kind" label="Borrower type">
        <NativeSelect id="is-kind" value={v.kind} onChange={(e) => set({ kind: e.target.value === 'employee' ? 'employee' : 'student', person: null })}>
          <option value="student">Student</option>
          <option value="employee">Employee</option>
        </NativeSelect>
      </Field>
      <Field id="is-person" label="Borrower" wide>
        <PersonPicker id="is-person" kind={v.kind} value={v.person} onChange={(person) => set({ person })} />
      </Field>
      <Field id="is-due" label="Due date (optional)">
        <Input id="is-due" type="date" min={todayLocal()} value={v.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
      </Field>
      <p className="self-end pb-2 text-xs text-muted-foreground">Leave empty to use the lending rules.</p>
    </FormDialog>
  );
}

function ReturnDialog({ loan, onClose }: { loan: LibraryLoanRow | null; onClose: () => void }) {
  const money = useMoney();
  const [v, set] = useDialogState(loan, () => ({ isLost: false, charge: String(loan?.copy.book.price ?? ''), note: '' }));
  const { busy, save } = useSave('library');
  const late = loan ? daysLate(loan.dueDate, todayLocal()) : 0;
  return (
    <FormDialog
      open={loan !== null}
      onOpenChange={(o) => !o && onClose()}
      title="Return this book"
      description={loan ? `${loan.copy.book.title} (${loan.copy.accessionNumber}) · ${borrower(loan).name}` : ''}
      submitLabel={v.isLost ? 'Record as lost' : 'Return book'}
      busy={busy}
      onSubmit={() =>
        save(() => api.post(`/library/loans/${loan!.id}/return`, { isLost: v.isLost, replacementCharge: v.isLost ? Number(v.charge || 0) : 0, note: orNull(v.note) }), v.isLost ? 'Book recorded as lost' : 'Book returned', 'Could not return the book.')
      }
    >
      {late > 0 && (
        <p className="text-sm sm:col-span-2">
          {late} {late === 1 ? 'day' : 'days'} late{loan!.fineToday > 0 ? `. Fine: ${money(loan!.fineToday)}` : '. No fine is charged.'}
        </p>
      )}
      <div className="flex items-center gap-2 sm:col-span-2">
        <Switch id="rt-lost" checked={v.isLost} onCheckedChange={(isLost) => set({ isLost })} />
        <Label htmlFor="rt-lost">The book is lost</Label>
      </div>
      {v.isLost && (
        <Field id="rt-charge" label="Replacement charge">
          <Input id="rt-charge" type="number" min="0" step="0.01" value={v.charge} onChange={(e) => set({ charge: e.target.value })} />
        </Field>
      )}
      <Field id="rt-note" label="Note (optional)" wide>
        <Input id="rt-note" value={v.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

function FineDialog({ loan, onClose }: { loan: LibraryLoanRow | null; onClose: () => void }) {
  const money = useMoney();
  const [v, set] = useDialogState(loan, () => ({ waive: false, note: '', ...newPayment() }));
  const { busy, save } = useSave('library', 'finance');
  return (
    <FormDialog
      open={loan !== null}
      onOpenChange={(o) => !o && onClose()}
      title="Settle the fine"
      description={loan ? `${borrower(loan).name} · ${money(loan.fineAmount)} for ${loan.copy.book.title}` : ''}
      submitLabel={v.waive ? 'Waive fine' : 'Record payment'}
      busy={busy}
      disabled={v.waive ? v.note.trim().length < 5 : !paymentReady(v)}
      onSubmit={() =>
        save(
          () => api.post(`/library/loans/${loan!.id}/fine`, v.waive ? { action: 'WAIVED', note: v.note } : { action: 'PAID', paidOn: v.paidOn, method: v.method, reference: orNull(v.reference) }),
          v.waive ? 'Fine waived' : 'Fine paid',
          'Could not settle the fine.',
        )
      }
    >
      <div className="flex items-center gap-2 sm:col-span-2">
        <Switch id="fn-waive" checked={v.waive} onCheckedChange={(waive) => set({ waive })} />
        <Label htmlFor="fn-waive">Waive this fine</Label>
      </div>
      {v.waive ? (
        <Field id="fn-note" label="Reason" wide>
          <Textarea id="fn-note" rows={2} value={v.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      ) : (
        <PaymentFields value={v} onChange={set} />
      )}
    </FormDialog>
  );
}

export function LoansTab() {
  const { canAny } = useSession();
  const [view, setView] = useState('OPEN');
  const [open, setOpen] = useState(false);
  const [returning, setReturning] = useState<LibraryLoanRow | null>(null);
  const [fining, setFining] = useState<LibraryLoanRow | null>(null);
  const { busy, save } = useSave('library');
  const canEdit = canAny('library:edit');
  const scanRef = useRef<HTMLInputElement>(null);
  /** Scan (or type) a copy number and press Enter to take it back. */
  const scanReturn = async (code: string) => {
    try {
      const found = await api.get<{ items: LibraryLoanRow[] }>('/library/loans', { view: 'OPEN', accessionNumber: code, pageSize: 1 });
      if (found.items[0]) setReturning(found.items[0]);
      else toast.error(`No copy numbered ${code.toUpperCase()} is on loan.`);
      if (scanRef.current) scanRef.current.value = '';
    } catch (e) {
      toast.error(errorText(e, 'Could not look up the copy.'));
    }
  };
  const columns = useMemo<AppColumnDef<LibraryLoanRow>[]>(
    () => [
      {
        id: 'book',
        header: 'Book',
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.copy.book.title}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.copy.accessionNumber}</p>
          </div>
        ),
      },
      {
        id: 'borrower',
        header: 'Borrower',
        cell: (c) => (
          <div>
            <p>{borrower(c.row.original).name}</p>
            <p className="text-xs text-muted-foreground">{borrower(c.row.original).number}</p>
          </div>
        ),
      },
      {
        id: 'due',
        header: 'Due',
        meta: { sortField: 'dueDate', className: 'hidden sm:table-cell' },
        cell: (c) => {
          const l = c.row.original;
          return (
            <div>
              <p>{formatDate(l.dueDate)}</p>
              <p className="text-xs text-muted-foreground">{l.returnedOn ? `${l.isLost ? 'Lost' : 'Returned'} ${formatDate(l.returnedOn)}` : `Issued ${formatDate(l.issuedOn)}`}</p>
            </div>
          );
        },
      },
      {
        id: 'status',
        header: 'Status',
        cell: (c) => {
          const l = c.row.original;
          return (
            <div className="flex flex-wrap gap-1">
              {l.isOverdue ? <Badge variant="destructive">Overdue</Badge> : <Badge variant={l.returnedOn ? 'muted' : 'info'}>{l.isLost ? 'Lost' : l.returnedOn ? 'Returned' : 'On loan'}</Badge>}
              {l.fineStatus !== 'NONE' && (
                <Badge variant={l.fineStatus === 'DUE' ? 'warning' : 'muted'}>
                  <Money value={l.fineAmount} /> {l.fineStatus === 'DUE' ? 'due' : l.fineStatus === 'PAID' ? 'paid' : 'waived'}
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => {
          const l = c.row.original;
          if (!canEdit) return null;
          return (
            <div className="flex flex-wrap justify-end gap-1">
              {!l.returnedOn && (
                <Button size="sm" variant="outline" onClick={() => setReturning(l)}>
                  <Undo2 /> Return
                </Button>
              )}
              {l.canRenew && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(() => api.post(`/library/loans/${l.id}/renew`, {}), 'Loan renewed', 'Could not renew the loan.')}>
                  <RotateCw /> Renew
                </Button>
              )}
              {l.fineStatus === 'DUE' && (
                <Button size="sm" variant="outline" onClick={() => setFining(l)}>
                  <Coins /> Fine
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [busy, canEdit, save],
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canEdit && (
          <div className="relative w-full sm:w-72">
            <ScanBarcode className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
            <Input ref={scanRef} aria-label="Return by copy number" placeholder="Scan a copy number to return it" className="pl-8" autoComplete="off" onKeyDown={onScanKey((code) => void scanReturn(code))} />
          </div>
        )}
        {canAny('library:create') && (
          <Button onClick={() => setOpen(true)}>
            <BookUp /> Issue book
          </Button>
        )}
      </div>
      <DataTable
        endpoint="/library/loans"
        queryKey={['library', 'loans']}
        columns={columns}
        params={view === 'FINES' ? { fineStatus: 'DUE' } : { view: view || undefined }}
        searchPlaceholder="Book, copy number or borrower…"
        emptyTitle="Nothing here"
        emptyDescription="Issued books appear here."
        toolbar={
          <NativeSelect aria-label="Show" value={view} onChange={(e) => setView(e.target.value)} className="w-44">
            <option value="OPEN">On loan</option>
            <option value="OVERDUE">Overdue</option>
            <option value="FINES">Fines due</option>
            <option value="RETURNED">Returned</option>
            <option value="">All loans</option>
          </NativeSelect>
        }
      />
      <IssueDialog open={open} onOpenChange={setOpen} />
      <ReturnDialog
        loan={returning}
        onClose={() => {
          setReturning(null);
          scanRef.current?.focus();
        }}
      />
      <FineDialog loan={fining} onClose={() => setFining(null)} />
    </div>
  );
}

const RULES = [
  { key: 'studentDays', label: 'Loan days for students' },
  { key: 'staffDays', label: 'Loan days for staff' },
  { key: 'studentLimit', label: 'Books at once for students' },
  { key: 'staffLimit', label: 'Books at once for staff' },
  { key: 'maxRenewals', label: 'Renewals per loan' },
  { key: 'finePerDay', label: 'Fine for each late day' },
] as const satisfies readonly { key: keyof LibrarySettings; label: string }[];

export function RulesTab() {
  const { canAny } = useSession();
  const canEdit = canAny('library:edit');
  const q = useQuery({ queryKey: ['library', 'settings'], queryFn: () => api.get<LibrarySettings>('/library/settings') });
  const [edit, setEdit] = useState<Record<string, string>>({});
  const { busy, save } = useSave('library');
  if (!q.data) return <Skeleton className="h-48" />;
  const value = (k: keyof LibrarySettings) => edit[k] ?? String(q.data[k]);
  return (
    <Card className="max-w-2xl">
      <CardContent className="space-y-4 p-6">
        <p className="text-sm text-muted-foreground">These rules apply to every campus. Changes affect new loans; fines use the rate on the day a book comes back.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {RULES.map((r) => (
            <Field key={r.key} id={`rule-${r.key}`} label={r.label}>
              <Input id={`rule-${r.key}`} type="number" min="0" step={r.key === 'finePerDay' ? '0.01' : '1'} disabled={!canEdit} value={value(r.key)} onChange={(e) => setEdit({ ...edit, [r.key]: e.target.value })} />
            </Field>
          ))}
        </div>
        {canEdit && (
          <Button
            loading={busy}
            disabled={Object.keys(edit).length === 0}
            onClick={() => void save(() => api.put('/library/settings', Object.fromEntries(RULES.map((r) => [r.key, Number(value(r.key))]))), 'Lending rules saved').then((ok) => ok && setEdit({}))}
          >
            Save rules
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
