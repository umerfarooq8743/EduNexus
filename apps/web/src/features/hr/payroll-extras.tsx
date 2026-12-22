'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Check, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { annualTax, LEAVE_STATUSES, LEAVE_STATUS_LABELS, PAYMENT_METHOD_LABELS, periodLabel, STAFF_LOAN_STATUSES, STAFF_LOAN_STATUS_LABELS, taxSlabsProblem, type StaffLoanStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { Money, monthOf, todayLocal, useMoney } from '@/features/fees/shared';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { EmployeePicker } from './employee-picker';
import { LeaveStatusBadge, personName } from './shared';
import type { EmployeeRow, OvertimeRow, PayrollSettings, StaffLoan, TaxTable } from './types';

const PAY_METHODS = ['BANK_TRANSFER', 'CASH', 'CHEQUE'] as const;
type PayMethod = (typeof PAY_METHODS)[number];

/** Runs a save, reports the outcome and refreshes HR and finance data. */
function useSave() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const save = async (work: () => Promise<unknown>, done: string, failed: string): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      toast.success(done);
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      await queryClient.invalidateQueries({ queryKey: ['finance'] });
      return true;
    } catch (e) {
      toast.error(errorText(e, failed));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, save };
}

/** Confirm a decision; rejecting needs a reason. */
function DecisionDialog({
  target,
  onClose,
  onDecide,
  busy,
}: {
  target: { title: string; body: string; approve: boolean } | null;
  onClose: () => void;
  onDecide: (note: string | null) => Promise<boolean>;
  busy: boolean;
}) {
  const [note, setNote] = useState('');
  const close = () => {
    onClose();
    setNote('');
  };
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          <DialogDescription>{target?.body}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="dec-note">{target?.approve ? 'Note (optional)' : 'Reason'}</Label>
          <Textarea id="dec-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Back
          </Button>
          <Button variant={target?.approve ? 'default' : 'destructive'} loading={busy} disabled={!target?.approve && note.trim().length < 5} onClick={() => void onDecide(note.trim() || null).then((ok) => ok && close())}>
            {target?.approve ? 'Approve' : 'Reject'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Overtime ─────────────────────────────────────────────────────────────────

function OvertimeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const init = () => ({
    employee: null as EmployeeRow | null,
    date: todayLocal(),
    hours: '',
    reason: '',
  });
  const [v, setV] = useState(init);
  const [key, setKey] = useState(false);
  const { busy, save } = useSave();
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  const submit = async () => {
    const ok = await save(
      () =>
        api.post('/overtime', {
          employeeId: v.employee?.id,
          date: v.date,
          hours: Number(v.hours),
          reason: v.reason,
        }),
      'Overtime recorded',
      'Could not record the overtime.',
    );
    if (ok) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Record overtime</DialogTitle>
          <DialogDescription>Once someone else approves it, it is paid with that month’s payroll.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <EmployeePicker id="ot-employee" value={v.employee} onChange={(employee) => setV({ ...v, employee })} />
          <div className="grid gap-1.5">
            <Label htmlFor="ot-date">Date</Label>
            <Input id="ot-date" type="date" value={v.date} max={todayLocal()} onChange={(e) => setV({ ...v, date: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ot-hours">Hours</Label>
            <Input id="ot-hours" type="number" min="0.25" max="16" step="0.25" value={v.hours} onChange={(e) => setV({ ...v, hours: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ot-reason">Reason</Label>
            <Textarea id="ot-reason" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!v.employee || !v.date || !(Number(v.hours) > 0) || !v.reason.trim()}>
            Record overtime
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function OvertimeTab() {
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [period, setPeriod] = useState('');
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<{ row: OvertimeRow; approve: boolean } | null>(null);
  const { busy, save } = useSave();
  const columns = useMemo<AppColumnDef<OvertimeRow>[]>(
    () => [
      {
        id: 'employee',
        header: 'Employee',
        cell: (c) => (
          <div>
            <p className="font-medium">{personName(c.row.original.employee)}</p>
            <p className="text-xs text-muted-foreground">{formatDate(c.row.original.date)}</p>
          </div>
        ),
      },
      {
        id: 'hours',
        header: 'Hours',
        meta: { className: 'text-right', sortField: 'hours' },
        cell: (c) => <span className="tabular-nums">{c.row.original.hours}</span>,
      },
      {
        id: 'reason',
        header: 'Reason',
        meta: { className: 'hidden md:table-cell max-w-xs' },
        cell: (c) => <span className="line-clamp-2 text-sm">{c.row.original.reason}</span>,
      },
      {
        id: 'status',
        header: 'Status',
        cell: (c) => (
          <div className="space-y-0.5">
            <LeaveStatusBadge status={c.row.original.status} />
            {c.row.original.decisionNote && <p className="text-xs text-muted-foreground">{c.row.original.decisionNote}</p>}
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => {
          const row = c.row.original;
          return (
            <div className="flex flex-wrap justify-end gap-1">
              {row.canApprove && (
                <Button size="sm" variant="outline" onClick={() => setTarget({ row, approve: true })}>
                  <Check /> Approve
                </Button>
              )}
              {row.canReject && (
                <Button size="sm" variant="ghost" onClick={() => setTarget({ row, approve: false })}>
                  <X /> Reject
                </Button>
              )}
              {row.canCancel && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(() => api.post(`/overtime/${row.id}/cancel`, {}), 'Overtime cancelled', 'Could not cancel the overtime.')}>
                  <Undo2 /> Cancel
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [busy, save],
  );
  return (
    <div className="space-y-3">
      {canAny('staff_attendance:create') && (
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Plus /> Record overtime
          </Button>
        </div>
      )}
      <DataTable
        endpoint="/overtime"
        queryKey={['hr', 'overtime']}
        columns={columns}
        params={{ status: status || undefined, period: period || undefined }}
        searchPlaceholder="Employee…"
        emptyTitle="No overtime"
        emptyDescription="Extra hours recorded here are paid with the month’s payroll once approved."
        toolbar={
          <>
            <Input aria-label="Month" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-44" />
            <NativeSelect aria-label="Overtime status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
              <option value="">All statuses</option>
              {LEAVE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {LEAVE_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
      <OvertimeDialog open={open} onOpenChange={setOpen} />
      <DecisionDialog
        busy={busy}
        target={
          target && {
            approve: target.approve,
            title: target.approve ? 'Approve this overtime?' : 'Reject this overtime?',
            body: `${personName(target.row.employee)} · ${target.row.hours} h on ${formatDate(target.row.date)}`,
          }
        }
        onClose={() => setTarget(null)}
        onDecide={(note) =>
          save(
            () =>
              api.post(`/overtime/${target!.row.id}/decision`, {
                decision: target!.approve ? 'APPROVED' : 'REJECTED',
                note,
              }),
            target!.approve ? 'Overtime approved' : 'Overtime rejected',
            'Could not update the overtime.',
          )
        }
      />
    </div>
  );
}

// ── Loans ────────────────────────────────────────────────────────────────────

const LOAN_VARIANT: Record<StaffLoanStatus, 'success' | 'warning' | 'info' | 'muted' | 'destructive'> = {
  PENDING: 'warning',
  APPROVED: 'info',
  REJECTED: 'destructive',
  CANCELLED: 'muted',
  PAID_OUT: 'success',
};

function LoanDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const init = () => ({
    employee: null as EmployeeRow | null,
    amount: '',
    installment: '',
    firstPeriod: monthOf(0),
    reason: '',
  });
  const [v, setV] = useState(init);
  const [key, setKey] = useState(false);
  const { busy, save } = useSave();
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  const months = Number(v.amount) > 0 && Number(v.installment) > 0 ? Math.ceil(Number(v.amount) / Number(v.installment)) : 0;
  const submit = async () => {
    const ok = await save(
      () =>
        api.post('/staff-loans', {
          employeeId: v.employee?.id,
          amount: Number(v.amount),
          installment: Number(v.installment),
          firstPeriod: v.firstPeriod,
          reason: v.reason,
        }),
      'Loan requested',
      'Could not request the loan.',
    );
    if (ok) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Request a loan or advance</DialogTitle>
          <DialogDescription>Someone else approves it and pays it out. Payroll then deducts it month by month.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <EmployeePicker id="ln-employee" value={v.employee} onChange={(employee) => setV({ ...v, employee })} />
          <div className="grid gap-1.5">
            <Label htmlFor="ln-amount">Loan amount</Label>
            <Input id="ln-amount" type="number" min="0" step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ln-installment">Deduct each month</Label>
            <Input id="ln-installment" type="number" min="0" step="0.01" value={v.installment} onChange={(e) => setV({ ...v, installment: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ln-period">First deduction</Label>
            <Input id="ln-period" type="month" value={v.firstPeriod} min={monthOf(0)} onChange={(e) => setV({ ...v, firstPeriod: e.target.value })} />
          </div>
          {months > 0 && (
            <p className="self-end pb-2 text-sm text-muted-foreground">
              Repaid in {months} month{months === 1 ? '' : 's'}
            </p>
          )}
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ln-reason">Reason</Label>
            <Textarea id="ln-reason" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!v.employee || !months || !v.firstPeriod || v.reason.trim().length < 5}>
            Request loan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LoanMoneyDialog({ target, onClose }: { target: { loan: StaffLoan; kind: 'pay' | 'repay' } | null; onClose: () => void }) {
  const money = useMoney();
  const init = () => ({
    amount: target?.kind === 'repay' ? String(target.loan.balance) : '',
    paidOn: todayLocal(),
    method: 'BANK_TRANSFER' as PayMethod,
    reference: '',
  });
  const [v, setV] = useState(init);
  const [key, setKey] = useState<typeof target>(null);
  const { busy, save } = useSave();
  if (target !== key) {
    setKey(target);
    if (target) setV(init());
  }
  const repay = target?.kind === 'repay';
  const submit = async () => {
    if (!target) return;
    const body = { paidOn: v.paidOn, method: v.method, reference: v.reference.trim() || null };
    const ok = repay
      ? await save(
          () =>
            api.post(`/staff-loans/${target.loan.id}/repayments`, {
              ...body,
              amount: Number(v.amount),
            }),
          'Repayment recorded',
          'Could not record the repayment.',
        )
      : await save(() => api.post(`/staff-loans/${target.loan.id}/pay-out`, body), 'Loan paid out', 'Could not pay out the loan.');
    if (ok) onClose();
  };
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{repay ? 'Record a repayment' : 'Pay out this loan'}</DialogTitle>
          <DialogDescription>
            {target &&
              (repay
                ? `${personName(target.loan.employee)} · ${target.loan.number} · ${money(target.loan.balance)} left. Use this for money paid back outside payroll.`
                : `Records ${money(target.loan.amount)} paid to ${personName(target.loan.employee)} and posts it to the books.`)}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {repay && (
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="lm-amount">Amount</Label>
              <Input id="lm-amount" type="number" min="0" step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="lm-date">Paid on</Label>
            <Input id="lm-date" type="date" value={v.paidOn} max={todayLocal()} onChange={(e) => setV({ ...v, paidOn: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lm-method">Method</Label>
            <NativeSelect id="lm-method" value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PayMethod })}>
              {PAY_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="lm-ref">Reference{v.method === 'CASH' ? ' (optional)' : ''}</Label>
            <Input id="lm-ref" value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={(v.method !== 'CASH' && !v.reference.trim()) || (repay && !(Number(v.amount) > 0))}>
            {repay ? 'Record repayment' : 'Pay out'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LoansTab() {
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<{ row: StaffLoan; approve: boolean } | null>(null);
  const [moneyFor, setMoneyFor] = useState<{ loan: StaffLoan; kind: 'pay' | 'repay' } | null>(null);
  const { busy, save } = useSave();
  const money = useMoney();
  const columns = useMemo<AppColumnDef<StaffLoan>[]>(
    () => [
      {
        id: 'employee',
        header: 'Employee',
        meta: { sortField: 'number' },
        cell: (c) => (
          <div>
            <p className="font-medium">{personName(c.row.original.employee)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.number}</p>
          </div>
        ),
      },
      {
        id: 'amount',
        header: 'Loan',
        meta: { className: 'text-right', sortField: 'amount' },
        cell: (c) => (
          <div>
            <Money value={c.row.original.amount} />
            <p className="hidden text-xs text-muted-foreground sm:block">
              <Money value={c.row.original.installment} /> a month from {periodLabel(c.row.original.firstPeriod)}
            </p>
          </div>
        ),
      },
      {
        id: 'balance',
        header: 'Left to repay',
        meta: { className: 'hidden text-right md:table-cell' },
        cell: (c) => (c.row.original.status === 'PAID_OUT' ? <Money value={c.row.original.balance} /> : '—'),
      },
      {
        id: 'status',
        header: 'Status',
        cell: (c) => {
          const l = c.row.original;
          const done = l.status === 'PAID_OUT' && l.balance === 0;
          return (
            <div className="space-y-0.5">
              <Badge variant={done ? 'muted' : LOAN_VARIANT[l.status]}>{done ? 'Repaid' : STAFF_LOAN_STATUS_LABELS[l.status]}</Badge>
              {l.decisionNote && <p className="text-xs text-muted-foreground">{l.decisionNote}</p>}
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => {
          const row = c.row.original;
          return (
            <div className="flex flex-wrap justify-end gap-1">
              {row.canApprove && (
                <Button size="sm" variant="outline" onClick={() => setDecision({ row, approve: true })}>
                  <Check /> Approve
                </Button>
              )}
              {row.canReject && (
                <Button size="sm" variant="ghost" onClick={() => setDecision({ row, approve: false })}>
                  <X /> Reject
                </Button>
              )}
              {row.canPayOut && (
                <Button size="sm" variant="outline" onClick={() => setMoneyFor({ loan: row, kind: 'pay' })}>
                  <Banknote /> Pay out
                </Button>
              )}
              {row.canRepay && (
                <Button size="sm" variant="ghost" onClick={() => setMoneyFor({ loan: row, kind: 'repay' })}>
                  <Undo2 /> Repayment
                </Button>
              )}
              {row.canCancel && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(() => api.post(`/staff-loans/${row.id}/cancel`, {}), 'Loan request withdrawn', 'Could not withdraw the request.')}>
                  <X /> Withdraw
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [busy, save],
  );
  return (
    <div className="space-y-3">
      {canAny('payroll:create') && (
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Plus /> Request loan
          </Button>
        </div>
      )}
      <DataTable
        endpoint="/staff-loans"
        queryKey={['hr', 'staff-loans']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Employee or loan number…"
        emptyTitle="No staff loans"
        emptyDescription="Loans and salary advances appear here."
        toolbar={
          <NativeSelect aria-label="Loan status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-48">
            <option value="">All statuses</option>
            {STAFF_LOAN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STAFF_LOAN_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <LoanDialog open={open} onOpenChange={setOpen} />
      <LoanMoneyDialog target={moneyFor} onClose={() => setMoneyFor(null)} />
      <DecisionDialog
        busy={busy}
        target={
          decision && {
            approve: decision.approve,
            title: decision.approve ? 'Approve this loan?' : 'Reject this loan?',
            body: `${personName(decision.row.employee)} · ${money(decision.row.amount)}, ${money(decision.row.installment)} a month from ${periodLabel(decision.row.firstPeriod)} · ${decision.row.reason}`,
          }
        }
        onClose={() => setDecision(null)}
        onDecide={(note) =>
          save(
            () =>
              api.post(`/staff-loans/${decision!.row.id}/decision`, {
                decision: decision!.approve ? 'APPROVED' : 'REJECTED',
                note,
              }),
            decision!.approve ? 'Loan approved' : 'Loan rejected',
            'Could not update the loan.',
          )
        }
      />
    </div>
  );
}

// ── Income tax and overtime rate ─────────────────────────────────────────────

function TaxTableDialog({ table, open, onOpenChange }: { table: TaxTable | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const money = useMoney();
  const init = () => ({
    name: table?.name ?? '',
    startDate: table?.startDate ?? '',
    endDate: table?.endDate ?? '',
    slabs: (table?.slabs ?? [{ from: 0, rate: 0 }]).map((s) => ({
      from: String(s.from),
      rate: String(s.rate),
    })),
    sample: '',
  });
  const [v, setV] = useState(init);
  const [key, setKey] = useState(false);
  const { busy, save } = useSave();
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  const slabs = v.slabs.map((s) => ({ from: Number(s.from || NaN), rate: Number(s.rate || NaN) }));
  const problem = slabs.some((s) => Number.isNaN(s.from) || Number.isNaN(s.rate)) ? 'Fill in every slab.' : taxSlabsProblem(slabs);
  const setSlab = (i: number, patch: Partial<{ from: string; rate: string }>) => setV({ ...v, slabs: v.slabs.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const submit = async () => {
    const body = { name: v.name, startDate: v.startDate, endDate: v.endDate, slabs };
    const ok = await save(
      () => (table ? api.put(`/payroll-setup/tax-tables/${table.id}`, body) : api.post('/payroll-setup/tax-tables', body)),
      table ? 'Tax table updated' : 'Tax table added',
      'Could not save the tax table.',
    );
    if (ok) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{table ? 'Edit tax table' : 'Add a tax table'}</DialogTitle>
          <DialogDescription>Enter the official slabs for yearly income. Each rate applies only to the income inside its slab.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="tx-name">Name</Label>
            <Input id="tx-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Tax year" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="tx-start">From</Label>
            <Input id="tx-start" type="date" value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="tx-end">To</Label>
            <Input id="tx-end" type="date" value={v.endDate} onChange={(e) => setV({ ...v, endDate: e.target.value })} />
          </div>
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_6rem_2.5rem] gap-2 text-sm font-medium">
            <span>Yearly income above</span>
            <span>Rate %</span>
          </div>
          {v.slabs.map((s, i) => (
            <div key={i} className="grid grid-cols-[1fr_6rem_2.5rem] items-center gap-2">
              <Input aria-label={`Slab ${i + 1} income above`} type="number" min="0" value={s.from} disabled={i === 0} onChange={(e) => setSlab(i, { from: e.target.value })} />
              <Input aria-label={`Slab ${i + 1} rate`} type="number" min="0" max="100" step="0.01" value={s.rate} onChange={(e) => setSlab(i, { rate: e.target.value })} />
              {i > 0 && (
                <Button size="sm" variant="ghost" aria-label={`Remove slab ${i + 1}`} onClick={() => setV({ ...v, slabs: v.slabs.filter((_, j) => j !== i) })}>
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
          <Button size="sm" variant="outline" disabled={v.slabs.length >= 20} onClick={() => setV({ ...v, slabs: [...v.slabs, { from: '', rate: '' }] })}>
            <Plus /> Add slab
          </Button>
          {problem && v.slabs.length > 1 && <p className="text-sm text-destructive">{problem}</p>}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="tx-sample">Check with a monthly taxable salary (optional)</Label>
          <Input id="tx-sample" type="number" min="0" value={v.sample} onChange={(e) => setV({ ...v, sample: e.target.value })} />
          {!problem && Number(v.sample) > 0 && <p className="text-sm text-muted-foreground">Tax each month: {money(annualTax(Number(v.sample) * 12, slabs) / 12)}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!v.name.trim() || !v.startDate || !v.endDate || !!problem}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OvertimeRateCard({ canConfigure }: { canConfigure: boolean }) {
  const q = useQuery({
    queryKey: ['hr', 'payroll-settings'],
    queryFn: () => api.get<PayrollSettings>('/payroll-setup/settings'),
  });
  const [edit, setEdit] = useState<{ hoursPerDay: string; overtimeMultiplier: string } | null>(null);
  const { busy, save } = useSave();
  if (!q.data) return <Skeleton className="h-32" />;
  const v = edit ?? {
    hoursPerDay: String(q.data.hoursPerDay),
    overtimeMultiplier: String(q.data.overtimeMultiplier),
  };
  const submit = async () => {
    const ok = await save(
      () =>
        api.put('/payroll-setup/settings', {
          hoursPerDay: Number(v.hoursPerDay),
          overtimeMultiplier: Number(v.overtimeMultiplier),
        }),
      'Overtime rate saved',
      'Could not save the overtime rate.',
    );
    if (ok) setEdit(null);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Overtime rate</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">Basic salary ÷ (working days × hours in a day) × rate × overtime hours.</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="ps-hours">Hours in a working day</Label>
            <Input id="ps-hours" type="number" min="1" max="24" step="0.25" className="w-40" disabled={!canConfigure} value={v.hoursPerDay} onChange={(e) => setEdit({ ...v, hoursPerDay: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ps-rate">Rate (times normal pay)</Label>
            <Input id="ps-rate" type="number" min="1" max="5" step="0.01" className="w-40" disabled={!canConfigure} value={v.overtimeMultiplier} onChange={(e) => setEdit({ ...v, overtimeMultiplier: e.target.value })} />
          </div>
          {canConfigure && (
            <Button onClick={() => void submit()} loading={busy} disabled={!edit}>
              Save rate
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function PayrollSetupTab() {
  const { canAny } = useSession();
  const canConfigure = canAny('payroll:configure');
  const money = useMoney();
  const q = useQuery({
    queryKey: ['hr', 'tax-tables'],
    queryFn: () => api.get<{ items: TaxTable[] }>('/payroll-setup/tax-tables'),
  });
  const [editing, setEditing] = useState<TaxTable | null>(null);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<TaxTable | null>(null);
  const { busy, save } = useSave();
  return (
    <div className="space-y-4">
      <OvertimeRateCard canConfigure={canConfigure} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Income tax tables</h2>
        {canConfigure && (
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add tax table
          </Button>
        )}
      </div>
      <Alert variant="info">
        When a table covers the payroll month, tax is worked out from its slabs and replaces any fixed income-tax deduction on the salary. Without one, the fixed deduction is used. Confirm the slabs with your accountant.
      </Alert>
      {q.isLoading && <Skeleton className="h-32" />}
      {q.data?.items.length === 0 && <p className="text-sm text-muted-foreground">No tax tables yet.</p>}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {q.data?.items.map((t) => (
          <Card key={t.id}>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{t.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(t.startDate)} – {formatDate(t.endDate)}
                  </p>
                </div>
                {canConfigure && (
                  <div className="flex">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${t.name}`}
                      onClick={() => {
                        setEditing(t);
                        setOpen(true);
                      }}
                    >
                      <Pencil />
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete ${t.name}`} onClick={() => setRemoving(t)}>
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </div>
              <ul className="text-sm">
                {t.slabs.map((s) => (
                  <li key={s.from} className="flex justify-between border-b py-1 last:border-0">
                    <span>Above {money(s.from)}</span>
                    <span className="tabular-nums">{s.rate}%</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
      <TaxTableDialog table={editing} open={open} onOpenChange={setOpen} />
      <Dialog open={removing !== null} onOpenChange={(o) => !o && !busy && setRemoving(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this tax table?</DialogTitle>
            <DialogDescription>{removing?.name}. Finalized payrolls keep their tax; new and recalculated ones stop using this table.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)} disabled={busy}>
              Back
            </Button>
            <Button
              variant="destructive"
              loading={busy}
              onClick={() => void save(() => api.delete(`/payroll-setup/tax-tables/${removing!.id}`), 'Tax table deleted', 'Could not delete the tax table.').then((ok) => ok && setRemoving(null))}
            >
              Delete table
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
