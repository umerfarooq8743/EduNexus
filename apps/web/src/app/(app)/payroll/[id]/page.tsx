'use client';

import { use, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Banknote, CheckCircle2, Download, Printer, RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { PAYMENT_METHOD_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, downloadFile, errorText } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/page-header';
import { Money, todayLocal, useMoney } from '@/features/fees/shared';
import { PayrollStatusBadge, personName } from '@/features/hr/shared';
import type { PayrollRunDetail } from '@/features/hr/types';

const PAY_METHODS = ['BANK_TRANSFER', 'CASH', 'CHEQUE'] as const;
type PayMethod = (typeof PAY_METHODS)[number];
type Step = 'finalize' | 'delete' | 'reverse' | null;

function PayDialog({ run, open, onOpenChange, onDone }: { run: PayrollRunDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => Promise<void> }) {
  const money = useMoney();
  const init = () => ({ paidOn: todayLocal(), method: 'BANK_TRANSFER' as PayMethod, reference: '' });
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
      await api.post(`/payroll-runs/${run.id}/pay`, { paidOn: v.paidOn, method: v.method, reference: v.reference.trim() || null });
      toast.success(`Payroll ${run.number} marked as paid`);
      await onDone();
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not record the salary payment.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Mark salaries as paid</DialogTitle>
          <DialogDescription>
            Records the payment of {money(run.netTotal)} to {run.employeeCount} employees and posts it to the books. A paid payroll can’t be reversed.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="pay-date">Paid on</Label>
            <Input id="pay-date" type="date" value={v.paidOn} max={todayLocal()} onChange={(e) => setV({ ...v, paidOn: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pay-method">Method</Label>
            <NativeSelect id="pay-method" value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PayMethod })}>
              {PAY_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="pay-ref">Reference{v.method === 'CASH' ? ' (optional)' : ''}</Label>
            <Input id="pay-ref" value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} placeholder={v.method === 'CHEQUE' ? 'Cheque number' : 'Bank batch or transfer reference'} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={v.method !== 'CASH' && !v.reference.trim()}>
            Mark as paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StepDialog({ run, step, onClose, onDone }: { run: PayrollRunDetail; step: Step; onClose: () => void; onDone: (deleted: boolean) => Promise<void> }) {
  const money = useMoney();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => {
    onClose();
    setReason('');
  };
  const copy = {
    finalize: {
      title: 'Finalize this payroll?',
      body: `Locks ${run.employeeCount} payslips (net ${money(run.netTotal)}) and posts the salary expense to the books. Employees can then see their payslips.`,
      button: 'Finalize payroll',
    },
    delete: { title: 'Delete this draft?', body: 'The draft and its payslips are removed. Nothing has been posted to the books yet.', button: 'Delete draft' },
    reverse: { title: 'Reverse this payroll?', body: 'Posts a reversing entry and unlocks the month so a corrected payroll can be prepared. The original stays on record.', button: 'Reverse payroll' },
  } as const;
  const c = step ? copy[step] : null;
  const run_ = async () => {
    if (!step) return;
    setBusy(true);
    try {
      if (step === 'finalize') await api.post(`/payroll-runs/${run.id}/finalize`, {});
      if (step === 'delete') await api.delete(`/payroll-runs/${run.id}`);
      if (step === 'reverse') await api.post(`/payroll-runs/${run.id}/reverse`, { reason: reason.trim() });
      toast.success(step === 'finalize' ? `Payroll ${run.number} finalized` : step === 'delete' ? 'Draft payroll deleted' : `Payroll ${run.number} reversed`);
      close();
      await onDone(step === 'delete');
    } catch (e) {
      toast.error(errorText(e, 'Could not update the payroll.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={step !== null} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{c?.title}</DialogTitle>
          <DialogDescription>{c?.body}</DialogDescription>
        </DialogHeader>
        {step === 'reverse' && (
          <div className="grid gap-1.5">
            <Label htmlFor="rev-reason">Reason</Label>
            <Textarea id="rev-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Back
          </Button>
          <Button variant={step === 'finalize' ? 'default' : 'destructive'} loading={busy} disabled={step === 'reverse' && reason.trim().length < 5} onClick={() => void run_()}>
            {c?.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, money }: { label: string; value: number; money?: boolean }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{money ? <Money value={value} /> : value}</p>
      </CardContent>
    </Card>
  );
}

export default function PayrollRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>(null);
  const [paying, setPaying] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const q = useQuery({ queryKey: ['hr', 'payroll-run', id], queryFn: () => api.get<PayrollRunDetail>(`/payroll-runs/${id}`) });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['hr'] });
    await queryClient.invalidateQueries({ queryKey: ['finance'] });
  };
  const [exporting, setExporting] = useState<'BANK' | 'REGISTER' | null>(null);
  const exportCsv = async (kind: 'BANK' | 'REGISTER') => {
    setExporting(kind);
    try {
      await downloadFile(`/payroll-runs/${id}/export`, { kind }, 'payroll.csv');
    } catch (e) {
      toast.error(errorText(e, 'Could not export the payroll.'));
    } finally {
      setExporting(null);
    }
  };
  const recalc = async () => {
    setRecalculating(true);
    try {
      await api.post(`/payroll-runs/${id}/recalculate`, {});
      toast.success('Payroll recalculated');
      await refresh();
    } catch (e) {
      toast.error(errorText(e, 'Could not recalculate the payroll.'));
    } finally {
      setRecalculating(false);
    }
  };
  const run = q.data;
  const history = useMemo(() => {
    if (!run) return [];
    const rows: { label: string; who: string; when: string; extra?: string }[] = [{ label: 'Prepared', who: personName(run.createdBy), when: run.createdAt }];
    if (run.finalizedAt && run.finalizedBy) rows.push({ label: 'Finalized', who: personName(run.finalizedBy), when: run.finalizedAt });
    if (run.paidAt && run.paidBy)
      rows.push({
        label: 'Paid',
        who: personName(run.paidBy),
        when: run.paidAt,
        extra: `${run.paidOn ? formatDate(run.paidOn) : ''}${run.paymentMethod ? ` · ${PAYMENT_METHOD_LABELS[run.paymentMethod]}` : ''}${run.paymentReference ? ` · ${run.paymentReference}` : ''}`,
      });
    if (run.reversedAt && run.reversedBy) rows.push({ label: 'Reversed', who: personName(run.reversedBy), when: run.reversedAt, extra: run.reverseReason ?? undefined });
    return rows;
  }, [run]);

  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (!run) return <Alert variant="destructive">{errorText(q.error, 'This payroll could not be loaded.')}</Alert>;

  return (
    <>
      <Link href="/payroll" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Payroll
      </Link>
      <PageHeader
        title={`Payroll · ${run.periodLabel}`}
        description={`${run.number} · ${run.campus.name} · ${run.workingDays} working days`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <PayrollStatusBadge status={run.status} />
            {run.canRecalculate && (
              <Button variant="outline" onClick={() => void recalc()} loading={recalculating}>
                <RefreshCw /> Recalculate
              </Button>
            )}
            {run.canDelete && (
              <Button variant="ghost" onClick={() => setStep('delete')}>
                <Trash2 /> Delete
              </Button>
            )}
            {run.canFinalize && (
              <Button onClick={() => setStep('finalize')}>
                <CheckCircle2 /> Finalize
              </Button>
            )}
            {run.canExport && (
              <>
                <Button variant="outline" onClick={() => void exportCsv('BANK')} loading={exporting === 'BANK'} disabled={exporting !== null}>
                  <Download /> Bank file
                </Button>
                <Button variant="outline" onClick={() => void exportCsv('REGISTER')} loading={exporting === 'REGISTER'} disabled={exporting !== null}>
                  <Download /> Register
                </Button>
              </>
            )}
            {(run.status === 'FINALIZED' || run.status === 'PAID') && (
              <Button variant="outline" asChild>
                <Link href={`/payroll/${run.id}/payslips`}>
                  <Printer /> Print payslips
                </Link>
              </Button>
            )}
            {run.canPay && (
              <Button onClick={() => setPaying(true)}>
                <Banknote /> Mark as paid
              </Button>
            )}
            {run.canReverse && (
              <Button variant="outline" onClick={() => setStep('reverse')}>
                <Undo2 /> Reverse
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {run.status === 'DRAFT' && run.finalizeBlockedReason && <Alert variant="warning">{run.finalizeBlockedReason}</Alert>}
        {run.status === 'DRAFT' && run.missingSalary.length > 0 && (
          <Alert variant="warning">
            Not included — no salary on record for this month: {run.missingSalary.map((m) => `${m.name} (${m.employeeNumber})`).join(', ')}.
          </Alert>
        )}
        {run.status === 'REVERSED' && <Alert variant="destructive">This payroll was reversed{run.reverseReason ? `: ${run.reverseReason}` : ''}. Its payslips are kept for the record.</Alert>}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Employees" value={run.employeeCount} />
          <Stat label="Gross pay" value={run.grossTotal} money />
          <Stat label="Unpaid days deducted" value={run.unpaidTotal} money />
          <Stat label="All deductions" value={run.deductionTotal} money />
          <Stat label="Net pay" value={run.netTotal} money />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Payslips</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead className="text-right">Days paid</TableHead>
                    <TableHead className="hidden text-right xl:table-cell">Gross</TableHead>
                    <TableHead className="hidden text-right xl:table-cell">Deductions</TableHead>
                    <TableHead className="text-right">Net</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {run.payslips.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <Link href={`/payroll/payslips/${p.id}`} className="font-medium hover:underline">
                          {p.employeeName}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {p.employee.employeeNumber}
                          {p.designation ? ` · ${p.designation}` : ''}
                        </p>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {p.payableDays}/{p.workingDays}
                      </TableCell>
                      <TableCell className="hidden text-right xl:table-cell">
                        <Money value={p.grossPay} />
                      </TableCell>
                      <TableCell className="hidden text-right xl:table-cell">
                        <Money value={p.totalDeductions} />
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        <Money value={p.netPay} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {history.map((h) => (
                <div key={h.label}>
                  <p className="font-medium">
                    {h.label} by {h.who}
                  </p>
                  <p className="text-xs text-muted-foreground">{formatDateTime(h.when)}</p>
                  {h.extra && <p className="text-xs text-muted-foreground">{h.extra}</p>}
                </div>
              ))}
              {run.note && <p className="border-t pt-3 text-muted-foreground">{run.note}</p>}
            </CardContent>
          </Card>
        </div>
      </div>
      <PayDialog run={run} open={paying} onOpenChange={setPaying} onDone={refresh} />
      <StepDialog
        run={run}
        step={step}
        onClose={() => setStep(null)}
        onDone={async (deleted) => {
          if (deleted) router.push('/payroll');
          await refresh();
        }}
      />
    </>
  );
}
