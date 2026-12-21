'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { Money, studentName, todayLocal } from '@/features/fees/shared';
import type { Expense } from '@/features/fees/types';
import { PayoutActionDialog, PayoutButtons, PayoutStatusCell, PayoutStatusFilter, type PayoutAction } from '@/features/finance/payouts';

function ExpenseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('expenses:create');
  const options = useQuery({
    queryKey: ['finance', 'expense-options'],
    queryFn: () => api.get<{ accounts: { id: string; code: string; name: string }[] }>('/expenses/options'),
    enabled: open,
  });
  const initial = () => ({ campusId: preferred, accountId: '', payee: '', description: '', billReference: '', expenseDate: todayLocal(), amount: '' });
  const [v, setV] = useState(initial);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(initial());
  }
  const accounts = options.data?.accounts ?? [];
  const accountId = v.accountId || (accounts.length === 1 ? accounts[0]!.id : '');
  const save = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ number: string }>('/expenses', { ...v, accountId, billReference: v.billReference || null });
      toast.success(`Expense ${res.number} submitted`, { description: 'Someone else approves it before it is paid.' });
      await queryClient.invalidateQueries({ queryKey: ['finance'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the expense.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New expense</DialogTitle>
          <DialogDescription>Record a bill or a purchase. It needs approval by someone else before it is paid.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {allowed.length > 1 && (
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="ex-campus">Campus</Label>
              <NativeSelect id="ex-campus" value={v.campusId} onChange={(e) => setV({ ...v, campusId: e.target.value })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ex-account">Expense account</Label>
            <NativeSelect id="ex-account" value={accountId} onChange={(e) => setV({ ...v, accountId: e.target.value })}>
              <option value="">Choose an account</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ex-payee">Paid to</Label>
            <Input id="ex-payee" value={v.payee} onChange={(e) => setV({ ...v, payee: e.target.value })} placeholder="Supplier or person" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ex-amount">Amount</Label>
            <Input id="ex-amount" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ex-date">Bill or expense date</Label>
            <Input id="ex-date" type="date" max={todayLocal()} value={v.expenseDate} onChange={(e) => setV({ ...v, expenseDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ex-bill">Bill number (optional)</Label>
            <Input id="ex-bill" value={v.billReference} onChange={(e) => setV({ ...v, billReference: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ex-description">Description</Label>
            <Input id="ex-description" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder="e.g. Electricity, December" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!v.campusId || !accountId || !v.payee.trim() || !v.description.trim() || !v.expenseDate || !Number(v.amount)}>
            Submit expense
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ExpensesPage() {
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<{ payout: Expense; action: PayoutAction } | null>(null);
  const columns = useMemo<AppColumnDef<Expense>[]>(
    () => [
      {
        id: 'number',
        header: 'Expense',
        meta: { sortField: 'number' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.payee}</p>
            <p className="font-mono text-xs text-muted-foreground">{c.row.original.number}</p>
          </div>
        ),
      },
      {
        id: 'description',
        header: 'For',
        meta: { className: 'hidden md:table-cell max-w-xs' },
        cell: (c) => (
          <div>
            <p className="line-clamp-2 text-sm">{c.row.original.description}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.account.name}
              {c.row.original.billReference ? ` · Bill ${c.row.original.billReference}` : ''} · {c.row.original.campus.name}
            </p>
          </div>
        ),
      },
      { id: 'expenseDate', header: 'Date', meta: { sortField: 'expenseDate', className: 'hidden sm:table-cell' }, cell: (c) => formatDate(c.row.original.expenseDate) },
      { id: 'amount', header: 'Amount', meta: { sortField: 'amount' }, cell: (c) => <Money value={c.row.original.amount} className="font-medium" /> },
      { id: 'requested', header: 'Requested by', meta: { className: 'hidden lg:table-cell' }, cell: (c) => <span className="text-sm">{studentName(c.row.original.requestedBy)}</span> },
      { id: 'status', header: 'Status', cell: (c) => <PayoutStatusCell payout={c.row.original} /> },
      { id: 'actions', header: '', cell: (c) => <PayoutButtons payout={c.row.original} onAction={(action) => setTarget({ payout: c.row.original, action })} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Expenses"
        description="Bills and purchases. Each one is approved by someone other than the requester, then paid."
        actions={
          canAny('expenses:create') && (
            <Button onClick={() => setOpen(true)}>
              <Plus /> New expense
            </Button>
          )
        }
      />
      <DataTable
        endpoint="/expenses"
        queryKey={['finance', 'expenses']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Payee, description or number…"
        emptyTitle="No expenses"
        emptyDescription="Bills and purchases you record appear here."
        toolbar={<PayoutStatusFilter value={status} onChange={setStatus} />}
      />
      <ExpenseDialog open={open} onOpenChange={setOpen} />
      <PayoutActionDialog noun="expense" endpoint="/expenses" target={target} describe={target?.payout.payee ?? ''} onClose={() => setTarget(null)} />
    </>
  );
}
