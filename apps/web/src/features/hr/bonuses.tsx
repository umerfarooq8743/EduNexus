'use client';

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Input, Label, Switch } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { Money, monthOf } from '@/features/fees/shared';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { EmployeePicker } from './employee-picker';
import { personName } from './shared';
import type { EmployeeRow, PayrollBonus } from './types';

function BonusDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const init = () => ({ employee: null as EmployeeRow | null, period: monthOf(0), amount: '', reason: '', isTaxable: true });
  const [v, setV] = useState(init);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/payroll-bonuses', { employeeId: v.employee?.id, period: v.period, amount: Number(v.amount), reason: v.reason, isTaxable: v.isTaxable });
      toast.success('Bonus added');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not add the bonus.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a one-off bonus</DialogTitle>
          <DialogDescription>It is paid as its own earning line by that month’s payroll. A draft payroll picks it up when it is recalculated; a finalized month can’t change.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <EmployeePicker id="bn-employee" value={v.employee} onChange={(employee) => setV({ ...v, employee })} />
          <div className="grid gap-1.5">
            <Label htmlFor="bn-period">Payroll month</Label>
            <Input id="bn-period" type="month" value={v.period} onChange={(e) => setV({ ...v, period: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="bn-amount">Amount</Label>
            <Input id="bn-amount" type="number" min="0" step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="bn-reason">Reason (shown on the payslip)</Label>
            <Input id="bn-reason" maxLength={120} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch id="bn-taxable" checked={v.isTaxable} onCheckedChange={(c) => setV({ ...v, isTaxable: c })} />
            <Label htmlFor="bn-taxable">Taxable (added on top of the month’s income tax when a tax table applies)</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.employee || !v.period || !(Number(v.amount) > 0) || v.reason.trim().length < 3}>
            Add bonus
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BonusesTab() {
  const queryClient = useQueryClient();
  const { canAny } = useSession();
  const [period, setPeriod] = useState('');
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<PayrollBonus | null>(null);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await api.delete(`/payroll-bonuses/${removing.id}`);
      toast.success('Bonus removed');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      setRemoving(null);
    } catch (e) {
      toast.error(errorText(e, 'Could not remove the bonus.'));
    } finally {
      setBusy(false);
    }
  };
  const columns = useMemo<AppColumnDef<PayrollBonus>[]>(
    () => [
      {
        id: 'employee',
        header: 'Employee',
        cell: (c) => (
          <div>
            <p className="font-medium">{personName(c.row.original.employee)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.employee.employeeNumber}</p>
          </div>
        ),
      },
      { id: 'period', header: 'Month', meta: { sortField: 'period' }, cell: (c) => c.row.original.periodLabel },
      { id: 'reason', header: 'Reason', cell: (c) => <span className="text-sm">{c.row.original.reason}</span> },
      { id: 'amount', header: 'Amount', meta: { sortField: 'amount' }, cell: (c) => <Money value={c.row.original.amount} /> },
      { id: 'tax', header: 'Tax', meta: { className: 'hidden md:table-cell' }, cell: (c) => (c.row.original.isTaxable ? 'Taxable' : <Badge variant="muted">Not taxable</Badge>) },
      {
        id: 'state',
        header: 'Status',
        cell: (c) => (c.row.original.locked ? <Badge variant="info">Payroll finalized</Badge> : <Badge variant="warning">Open</Badge>),
      },
      { id: 'by', header: 'Added by', meta: { className: 'hidden lg:table-cell' }, cell: (c) => <span className="text-sm">{personName(c.row.original.createdBy)}</span> },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          c.row.original.canRemove && (
            <Button size="sm" variant="ghost" aria-label={`Remove bonus for ${personName(c.row.original.employee)}`} onClick={() => setRemoving(c.row.original)}>
              <Trash2 />
            </Button>
          ),
      },
    ],
    [],
  );
  return (
    <div className="space-y-3">
      <DataTable
        endpoint="/payroll-bonuses"
        queryKey={['hr', 'payroll-bonuses']}
        columns={columns}
        params={{ period: period || undefined }}
        searchPlaceholder="Employee or reason…"
        emptyTitle="No bonuses"
        emptyDescription="One-off bonuses added for a payroll month appear here."
        toolbar={
          <>
            <Input aria-label="Month" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-44" />
            {canAny('payroll:create') && (
              <Button variant="outline" onClick={() => setOpen(true)}>
                <Plus /> Add bonus
              </Button>
            )}
          </>
        }
      />
      <BonusDialog open={open} onOpenChange={setOpen} />
      <Dialog open={removing !== null} onOpenChange={(o) => !o && !busy && setRemoving(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Remove this bonus?</DialogTitle>
            <DialogDescription>{removing ? `${personName(removing.employee)} · ${removing.periodLabel} · ${removing.reason}. A draft payroll drops it when recalculated.` : ''}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)} disabled={busy}>
              Back
            </Button>
            <Button variant="destructive" loading={busy} onClick={() => void remove()}>
              Remove bonus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
