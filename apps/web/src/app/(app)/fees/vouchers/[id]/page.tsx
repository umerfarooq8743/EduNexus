'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Banknote, HandCoins, Printer, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, periodLabel, type PaymentMethod } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/page-header';
import { Money, VoucherStatusBadge, studentName, todayLocal, useMoney } from '@/features/fees/shared';
import { PayoutStatusBadge } from '@/features/finance/payouts';
import type { VoucherDetail } from '@/features/fees/types';

function ReceiveDialog({ voucher, open, onOpenChange, onDone }: { voucher: VoucherDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => Promise<void> }) {
  const money = useMoney();
  const initial = () => ({ amount: voucher.payableToday.toFixed(2), method: 'CASH' as PaymentMethod, reference: '', paidOn: todayLocal(), note: '' });
  const [v, setV] = useState(initial);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(initial());
  }
  const save = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ receiptNumber: string; lateFeeCharged: number; voucherBalance: number }>(`/fee-vouchers/${voucher.id}/payments`, {
        ...v,
        reference: v.reference || null,
        note: v.note || null,
      });
      toast.success(`Payment recorded · ${res.receiptNumber}`, {
        description: `${res.lateFeeCharged ? `Late fee ${money(res.lateFeeCharged)} charged. ` : ''}Balance ${money(res.voucherBalance)}`,
      });
      await onDone();
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not record the payment.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Receive payment</DialogTitle>
          <DialogDescription>
            Voucher {voucher.number} · balance {money(voucher.balance)}
            {voucher.lateFeeIfPaidToday > 0 && ` + late fee ${money(voucher.lateFeeIfPaidToday)} if paid after the due date`}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="rp-amount">Amount</Label>
            <Input id="rp-amount" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="rp-date">Payment date</Label>
            <Input id="rp-date" type="date" value={v.paidOn} max={todayLocal()} onChange={(e) => setV({ ...v, paidOn: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="rp-method">Method</Label>
            <NativeSelect id="rp-method" value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PaymentMethod })}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="rp-ref">Reference{v.method === 'CASH' ? ' (optional)' : ''}</Label>
            <Input id="rp-ref" value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} placeholder={v.method === 'CHEQUE' ? 'Cheque number' : 'Transaction ID'} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="rp-note">Note (optional)</Label>
            <Input id="rp-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!Number(v.amount)}>
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RefundDialog({ voucher, open, onOpenChange, onDone }: { voucher: VoucherDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => Promise<void> }) {
  const money = useMoney();
  const [v, setV] = useState({ amount: '', reason: '' });
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV({ amount: voucher.refundable.toFixed(2), reason: '' });
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Request a refund</DialogTitle>
          <DialogDescription>
            Up to {money(voucher.refundable)} can be refunded. Someone else approves it before the money is paid out. To correct a wrong receipt, reverse the payment instead.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="rf-amount">Amount</Label>
            <Input id="rf-amount" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="rf-reason">Reason</Label>
            <Textarea id="rf-reason" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder="e.g. Student left the school" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!Number(v.amount) || v.reason.trim().length < 5}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await api.post<{ number: string }>(`/fee-vouchers/${voucher.id}/refunds`, { amount: v.amount, reason: v.reason.trim() });
                toast.success(`Refund ${res.number} requested`);
                await onDone();
                onOpenChange(false);
              } catch (e) {
                toast.error(errorText(e, 'Could not request the refund.'));
              } finally {
                setBusy(false);
              }
            }}
          >
            Request refund
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setReason('');
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="reason">Reason</Label>
          <Textarea id="reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Back
          </Button>
          <Button
            variant="destructive"
            loading={busy}
            disabled={reason.trim().length < 5}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(reason.trim());
                onOpenChange(false);
              } catch (e) {
                toast.error(errorText(e, 'Something went wrong.'));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function VoucherPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const queryClient = useQueryClient();
  const money = useMoney();
  const query = useQuery({ queryKey: ['fees', 'voucher', id], queryFn: () => api.get<VoucherDetail>(`/fee-vouchers/${id}`) });
  const [paying, setPaying] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reversing, setReversing] = useState<VoucherDetail['payments'][number] | null>(null);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['fees'] });
  };
  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Voucher not found.'}</Alert>;
  const v = query.data;
  const address = Object.values(v.campus.address ?? {}).filter(Boolean).join(', ');
  return (
    <>
      <PageHeader
        title={`Voucher ${v.number}`}
        description={`${studentName(v.student)} (${v.student.admissionNumber}) · ${v.schoolClass.name} – ${v.section.name} · ${periodLabel(v.period)}`}
        className="print:hidden"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" asChild>
              <Link href="/fees/vouchers">
                <ArrowLeft /> Vouchers
              </Link>
            </Button>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> Print
            </Button>
            {v.canCancel && (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                <Ban /> Cancel voucher
              </Button>
            )}
            {v.canRefund && (
              <Button variant="outline" onClick={() => setRefunding(true)}>
                <HandCoins /> Request refund
              </Button>
            )}
            {v.canReceive && v.balance > 0 && (
              <Button onClick={() => setPaying(true)}>
                <Banknote /> Receive payment
              </Button>
            )}
          </div>
        }
      />
      {v.status === 'CANCELLED' && (
        <Alert variant="warning" className="mb-4 print:hidden">
          Cancelled {formatDateTime(v.cancelledAt)}
          {v.cancelledBy ? ` by ${v.cancelledBy.firstName} ${v.cancelledBy.lastName}` : ''}: {v.cancelReason}
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2 print:shadow-none">
          <CardContent className="space-y-5 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
              <div>
                <p className="text-lg font-semibold">{v.organization?.name}</p>
                <p className="text-sm text-muted-foreground">{v.campus.name}</p>
                {address && <p className="text-xs text-muted-foreground">{address}</p>}
                {v.campus.phone && <p className="text-xs text-muted-foreground">{v.campus.phone}</p>}
              </div>
              <div className="text-right">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Fee voucher</p>
                <p className="font-mono text-lg font-semibold">{v.number}</p>
                <VoucherStatusBadge status={v.status} overdue={v.overdue} />
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Student</dt>
                <dd className="font-medium">{studentName(v.student)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Admission no.</dt>
                <dd className="font-medium">{v.student.admissionNumber}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Class</dt>
                <dd className="font-medium">
                  {v.schoolClass.name} – {v.section.name}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Month</dt>
                <dd className="font-medium">{periodLabel(v.period)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Issued</dt>
                <dd className="font-medium">{formatDate(v.issueDate)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Due by</dt>
                <dd className="font-medium">{formatDate(v.dueDate)}</dd>
              </div>
            </dl>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fee</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Concession</TableHead>
                  <TableHead className="text-right">Payable</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {v.lines.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>{l.description}</TableCell>
                    <TableCell className="text-right">
                      <Money value={l.amount} />
                    </TableCell>
                    <TableCell className="text-right">{l.concession ? <Money value={-l.concession} /> : '—'}</TableCell>
                    <TableCell className="text-right font-medium">
                      <Money value={l.net} />
                    </TableCell>
                  </TableRow>
                ))}
                {v.fineAmount > 0 && (
                  <TableRow>
                    <TableCell>Late fee</TableCell>
                    <TableCell className="text-right">
                      <Money value={v.fineAmount} />
                    </TableCell>
                    <TableCell className="text-right">—</TableCell>
                    <TableCell className="text-right font-medium">
                      <Money value={v.fineAmount} />
                    </TableCell>
                  </TableRow>
                )}
                <TableRow className="font-semibold">
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right">
                    <Money value={v.grossAmount + v.fineAmount} />
                  </TableCell>
                  <TableCell className="text-right">{v.concessionAmount ? <Money value={-v.concessionAmount} /> : '—'}</TableCell>
                  <TableCell className="text-right">
                    <Money value={v.netAmount + v.fineAmount} />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <div className="flex flex-wrap justify-end gap-x-8 gap-y-1 text-sm">
              <span>
                Paid <Money value={v.paidAmount} className="font-medium" />
              </span>
              <span>
                Balance <Money value={v.balance} className="font-semibold" />
              </span>
            </div>
            {v.lateFee > 0 && v.fineAmount === 0 && v.status !== 'CANCELLED' && (
              <p className="text-xs text-muted-foreground">A late fee of {money(v.lateFee)} applies if paid after {formatDate(v.dueDate)}.</p>
            )}
          </CardContent>
        </Card>
        <Card className="print:hidden">
          <CardHeader>
            <CardTitle className="text-base">Payments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {v.payments.length === 0 && <p className="text-sm text-muted-foreground">No payments yet.</p>}
            {v.payments.map((p) => (
              <div key={p.id} className="rounded-lg border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs">{p.receiptNumber}</span>
                  <Money value={p.amount} className={p.amount < 0 ? 'font-medium text-destructive' : 'font-medium'} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatDate(p.paidOn)} · {PAYMENT_METHOD_LABELS[p.method]}
                  {p.reference ? ` · ${p.reference}` : ''} · {p.receivedBy.firstName} {p.receivedBy.lastName}
                </p>
                {p.reversalOfId && <p className="text-xs text-destructive">Reversal: {p.reason}</p>}
                {p.reversal && <Badge variant="muted">Reversed by {p.reversal.receiptNumber}</Badge>}
                {v.canReverse && !p.reversalOfId && !p.reversal && (
                  <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-destructive" onClick={() => setReversing(p)}>
                    <Undo2 /> Reverse
                  </Button>
                )}
              </div>
            ))}
            {v.refunds.length > 0 && (
              <div className="space-y-2 border-t pt-3">
                <p className="text-sm font-medium">Refunds</p>
                {v.refunds.map((r) => (
                  <div key={r.id} className="flex items-start justify-between gap-2 text-sm">
                    <div>
                      <span className="font-mono text-xs">{r.number}</span>
                      <p className="text-xs text-muted-foreground">{r.reason}</p>
                    </div>
                    <div className="space-y-1 text-right">
                      <Money value={r.amount} className="block font-medium" />
                      <PayoutStatusBadge status={r.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <ReceiveDialog voucher={v} open={paying} onOpenChange={setPaying} onDone={refresh} />
      <RefundDialog voucher={v} open={refunding} onOpenChange={setRefunding} onDone={refresh} />
      <ReasonDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title="Cancel this voucher?"
        description="The voucher stays on record as cancelled and its accounting entry is reversed. You can generate a new voucher for the month afterwards."
        confirmLabel="Cancel voucher"
        onConfirm={async (reason) => {
          await api.post(`/fee-vouchers/${v.id}/cancel`, { reason });
          toast.success('Voucher cancelled');
          await refresh();
        }}
      />
      <ReasonDialog
        open={reversing !== null}
        onOpenChange={(o) => !o && setReversing(null)}
        title={`Reverse receipt ${reversing?.receiptNumber ?? ''}?`}
        description={`A negative receipt of ${money(reversing?.amount ?? 0)} is recorded and the voucher balance goes back up. The original receipt stays on record.`}
        confirmLabel="Reverse payment"
        onConfirm={async (reason) => {
          const res = await api.post<{ receiptNumber: string }>(`/fee-payments/${reversing!.id}/reverse`, { reason });
          toast.success(`Payment reversed · ${res.receiptNumber}`);
          await refresh();
        }}
      />
    </>
  );
}
