'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Banknote, Check, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, PAYOUT_STATUSES, PAYOUT_STATUS_LABELS, type PaymentMethod, type PayoutStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { studentName, todayLocal, useMoney } from '@/features/fees/shared';
import type { Payout } from '@/features/fees/types';
import { WorkflowNotice } from '@/features/workflows/shared';

const VARIANT: Record<PayoutStatus, 'warning' | 'info' | 'success' | 'destructive' | 'muted'> = {
  PENDING: 'warning',
  APPROVED: 'info',
  REJECTED: 'destructive',
  CANCELLED: 'muted',
  PAID: 'success',
  REVERSED: 'muted',
};
export function PayoutStatusBadge({ status }: { status: PayoutStatus }) {
  return <Badge variant={VARIANT[status]}>{PAYOUT_STATUS_LABELS[status]}</Badge>;
}

/** Status with who did what last. */
export function PayoutStatusCell({ payout: p }: { payout: Payout }) {
  const detail =
    p.status === 'REVERSED'
      ? `${studentName(p.reversedBy!)}: ${p.reversalReason}`
      : p.status === 'PAID'
        ? `${formatDate(p.paidOn)} · ${PAYMENT_METHOD_LABELS[p.paymentMethod!]}${p.paymentReference ? ` · ${p.paymentReference}` : ''}`
        : p.decidedBy
          ? `${studentName(p.decidedBy)}${p.decisionNote ? `: ${p.decisionNote}` : ''}`
          : null;
  return (
    <div className="space-y-0.5">
      <PayoutStatusBadge status={p.status} />
      {detail && <p className="max-w-56 whitespace-normal text-xs text-muted-foreground">{detail}</p>}
      <WorkflowNotice workflow={p.workflow} />
    </div>
  );
}

export function PayoutStatusFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <NativeSelect aria-label="Status" value={value} onChange={(e) => onChange(e.target.value)} className="w-48">
      <option value="">All statuses</option>
      {PAYOUT_STATUSES.map((s) => (
        <option key={s} value={s}>
          {PAYOUT_STATUS_LABELS[s]}
        </option>
      ))}
    </NativeSelect>
  );
}

export type PayoutAction = 'approve' | 'reject' | 'withdraw' | 'pay' | 'reverse';

export function PayoutButtons({ payout: p, onAction }: { payout: Payout; onAction: (a: PayoutAction) => void }) {
  return (
    <div className="flex justify-end gap-1">
      {p.canApprove && (
        <Button size="sm" variant="outline" onClick={() => onAction('approve')}>
          <Check /> Approve
        </Button>
      )}
      {p.canReject && (
        <Button size="sm" variant="ghost" onClick={() => onAction('reject')}>
          <X /> Reject
        </Button>
      )}
      {p.canWithdraw && (
        <Button size="sm" variant="ghost" onClick={() => onAction('withdraw')}>
          <X /> Withdraw
        </Button>
      )}
      {p.canPay && (
        <Button size="sm" variant="outline" onClick={() => onAction('pay')}>
          <Banknote /> Pay
        </Button>
      )}
      {p.canReverse && (
        <Button size="sm" variant="ghost" onClick={() => onAction('reverse')}>
          <Undo2 /> Reverse
        </Button>
      )}
    </div>
  );
}

const DONE: Record<PayoutAction, string> = { approve: 'approved', reject: 'rejected', withdraw: 'withdrawn', pay: 'paid', reverse: 'reversed' };
const VERB: Record<PayoutAction, string> = { approve: 'Approve', reject: 'Reject', withdraw: 'Withdraw', pay: 'Pay', reverse: 'Reverse' };

/** One dialog for every step: decide, withdraw, pay or reverse an expense or a refund. */
export function PayoutActionDialog({ noun, endpoint, target, describe, onClose }: { noun: 'expense' | 'refund'; endpoint: string; target: { payout: Payout; action: PayoutAction } | null; describe: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const money = useMoney();
  const initial = () => ({ text: '', method: 'CASH' as PaymentMethod, reference: '', paidOn: todayLocal() });
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<typeof target>(null);
  if (target !== key) {
    setKey(target);
    if (target) setV(initial());
  }
  if (!target) return null;
  const { payout, action } = target;
  const needsReason = action === 'reject' || action === 'reverse';
  const hint: Record<PayoutAction, string> = {
    approve: 'It is recorded in the books as owed, ready to be paid.',
    reject: 'Nothing is recorded in the books.',
    withdraw: 'The request is closed. You can submit a new one.',
    pay: 'The payment is recorded in the books straight away.',
    reverse: payout.status === 'PAID' ? 'The books will show the money as returned to the same account. Use this only if the money really came back or was never paid.' : 'It will no longer be owed.',
  };
  const submit = async () => {
    setBusy(true);
    try {
      const url = `${endpoint}/${payout.id}`;
      if (action === 'approve' || action === 'reject') await api.post(`${url}/decision`, { decision: action === 'approve' ? 'APPROVED' : 'REJECTED', note: v.text.trim() || null });
      else if (action === 'withdraw') await api.post(`${url}/withdraw`, {});
      else if (action === 'pay') await api.post(`${url}/pay`, { method: v.method, reference: v.reference || null, paidOn: v.paidOn });
      else await api.post(`${url}/reverse`, { reason: v.text.trim() });
      toast.success(`${noun === 'expense' ? 'Expense' : 'Refund'} ${payout.number} ${DONE[action]}`);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['finance'] }), queryClient.invalidateQueries({ queryKey: ['fees'] })]);
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not save this.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {VERB[action]} {noun} {payout.number}?
          </DialogTitle>
          <DialogDescription>
            {money(payout.amount)} · {describe}. {hint[action]}
          </DialogDescription>
        </DialogHeader>
        {action === 'pay' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="po-method">Method</Label>
              <NativeSelect id="po-method" value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PaymentMethod })}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="po-date">Payment date</Label>
              <Input id="po-date" type="date" value={v.paidOn} max={todayLocal()} onChange={(e) => setV({ ...v, paidOn: e.target.value })} />
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="po-ref">Reference{v.method === 'CASH' ? ' (optional)' : ''}</Label>
              <Input id="po-ref" value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} placeholder={v.method === 'CHEQUE' ? 'Cheque number' : 'Transaction ID'} />
            </div>
          </div>
        ) : (
          action !== 'withdraw' && (
            <div className="grid gap-1.5">
              <Label htmlFor="po-text">{needsReason ? 'Reason' : 'Note (optional)'}</Label>
              <Textarea id="po-text" rows={2} value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })} />
            </div>
          )
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button
            variant={action === 'approve' || action === 'pay' ? 'default' : 'destructive'}
            loading={busy}
            disabled={(needsReason && v.text.trim().length < 5) || (action === 'pay' && (!v.paidOn || (v.method !== 'CASH' && !v.reference.trim())))}
            onClick={submit}
          >
            {VERB[action]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
