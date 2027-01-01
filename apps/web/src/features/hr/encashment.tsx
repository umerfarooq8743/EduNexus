'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { LEAVE_STATUSES, LEAVE_STATUS_LABELS, periodLabel } from '@school/shared';
import { Button } from '@school/ui/button';
import { Input, Label, NativeSelect, Switch, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { Money } from '@/features/fees/shared';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { EmployeePicker } from './employee-picker';
import { LeaveStatusBadge, personName } from './shared';
import type { EmployeeRow, LeaveEncashment, LeaveType } from './types';

const dayWord = (n: number) => (n === 1 ? 'day' : 'days');

/** HR asks to pay out unused days of a leave type that allows encashment. */
function EncashDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const types = useQuery({ queryKey: ['hr', 'leave-types', 'active'], queryFn: () => api.get<{ items: LeaveType[] }>('/leave-types', { isActive: true, pageSize: 100 }), enabled: open });
  const encashable = (types.data?.items ?? []).filter((t) => t.allowsEncashment);
  const init = () => ({ employee: null as EmployeeRow | null, leaveTypeId: '', days: '1', reason: '' });
  const [v, setV] = useState(init);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  const type = encashable.find((t) => t.id === v.leaveTypeId);
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/leave-encashments', { employeeId: v.employee?.id, leaveTypeId: v.leaveTypeId, days: Number(v.days), reason: v.reason });
      toast.success('Encashment requested');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not request the encashment.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Encash unused leave</DialogTitle>
          <DialogDescription>
            Someone else approves it. Approved days leave this year’s balance at once and are paid by the next payroll of the employee’s campus, at basic salary ÷ that month’s working days per day.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <EmployeePicker id="enc-employee" value={v.employee} onChange={(employee) => setV({ ...v, employee })} />
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="enc-type">Leave type</Label>
            <NativeSelect id="enc-type" value={v.leaveTypeId} onChange={(e) => setV({ ...v, leaveTypeId: e.target.value })}>
              <option value="">Choose…</option>
              {encashable.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.maxEncashDays ? ` (up to ${t.maxEncashDays} days a year)` : ''}
                </option>
              ))}
            </NativeSelect>
            {types.data && !encashable.length && <p className="text-xs text-muted-foreground">No leave type allows encashment. Turn it on for a paid leave type first.</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="enc-days">Days</Label>
            <Input id="enc-days" type="number" min="0.5" step="0.5" max={type?.maxEncashDays ?? type?.daysPerYear ?? undefined} value={v.days} onChange={(e) => setV({ ...v, days: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="enc-reason">Reason</Label>
            <Textarea id="enc-reason" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.employee || !v.leaveTypeId || !(Number(v.days) > 0) || v.reason.trim().length < 3}>
            Request encashment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Action = { r: LeaveEncashment; kind: 'APPROVED' | 'REJECTED' | 'CANCEL' };

function ActionDialog({ action, onClose }: { action: Action | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const needsReason = action?.kind !== 'APPROVED';
  const close = () => {
    onClose();
    setNote('');
  };
  const run = async () => {
    if (!action) return;
    setBusy(true);
    try {
      if (action.kind === 'CANCEL') await api.post(`/leave-encashments/${action.r.id}/cancel`, { reason: note.trim() });
      else await api.post(`/leave-encashments/${action.r.id}/decision`, { decision: action.kind, note: note.trim() || null });
      toast.success(action.kind === 'APPROVED' ? 'Encashment approved' : action.kind === 'REJECTED' ? 'Encashment rejected' : 'Encashment cancelled');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      close();
    } catch (e) {
      toast.error(errorText(e, 'Could not update the encashment.'));
    } finally {
      setBusy(false);
    }
  };
  const title = action?.kind === 'APPROVED' ? 'Approve this encashment?' : action?.kind === 'REJECTED' ? 'Reject this encashment?' : 'Cancel this encashment?';
  return (
    <Dialog open={action !== null} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{action ? `${personName(action.r.employee)} · ${action.r.leaveType.name} · ${action.r.days} ${dayWord(action.r.days)} (${action.r.year})` : ''}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="enc-note">{needsReason ? 'Reason' : 'Note (optional)'}</Label>
          <Textarea id="enc-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Back
          </Button>
          <Button variant={action?.kind === 'APPROVED' ? 'default' : 'destructive'} loading={busy} disabled={needsReason && note.trim().length < 5} onClick={() => void run()}>
            {action?.kind === 'APPROVED' ? 'Approve' : action?.kind === 'REJECTED' ? 'Reject' : 'Cancel encashment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EncashmentsTab() {
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const canRequest = canAny('leave:create') && canAny('employees:view');
  const columns = useMemo<AppColumnDef<LeaveEncashment>[]>(
    () => [
      {
        id: 'employee',
        header: 'Employee',
        cell: (c) => (
          <div>
            <p className="font-medium">{personName(c.row.original.employee)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.employee.designation?.name ?? c.row.original.employee.employeeNumber}</p>
          </div>
        ),
      },
      {
        id: 'days',
        header: 'Leave',
        meta: { sortField: 'days' },
        cell: (c) => (
          <div>
            <p className="text-sm">
              {c.row.original.leaveType.name} · {c.row.original.days} {dayWord(c.row.original.days)}
            </p>
            <p className="text-xs text-muted-foreground">Balance of {c.row.original.year}</p>
          </div>
        ),
      },
      { id: 'reason', header: 'Reason', meta: { className: 'hidden md:table-cell max-w-xs' }, cell: (c) => <span className="line-clamp-2 text-sm">{c.row.original.reason}</span> },
      {
        id: 'status',
        header: 'Status',
        meta: { sortField: 'status' },
        cell: (c) => {
          const r = c.row.original;
          const by = r.decidedBy ?? r.cancelledBy;
          return (
            <div className="space-y-0.5">
              <LeaveStatusBadge status={r.status} />
              {by && (
                <p className="text-xs text-muted-foreground">
                  {personName(by)}
                  {r.cancelReason || r.decisionNote ? `: ${r.cancelReason ?? r.decisionNote}` : ''}
                </p>
              )}
            </div>
          );
        },
      },
      {
        id: 'payment',
        header: 'Payment',
        cell: (c) => {
          const r = c.row.original;
          if (r.paidIn)
            return (
              <div className="text-sm">
                <Money value={r.paidIn.amount} />
                <p className="text-xs text-muted-foreground">
                  Paid in {r.paidIn.runNumber} ({r.paidIn.periodLabel})
                </p>
              </div>
            );
          if (r.inDraft)
            return (
              <div className="text-sm">
                <Money value={r.inDraft.amount} />
                <p className="text-xs text-muted-foreground">In draft {r.inDraft.runNumber}</p>
              </div>
            );
          if (r.status === 'APPROVED' && r.fromPeriod) return <span className="text-xs text-muted-foreground">Due from the {periodLabel(r.fromPeriod)} payroll</span>;
          return <span className="text-xs text-muted-foreground">—</span>;
        },
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => (
          <div className="flex justify-end gap-1">
            {c.row.original.canApprove && (
              <Button size="sm" variant="outline" onClick={() => setAction({ r: c.row.original, kind: 'APPROVED' })}>
                <Check /> Approve
              </Button>
            )}
            {c.row.original.canReject && (
              <Button size="sm" variant="ghost" onClick={() => setAction({ r: c.row.original, kind: 'REJECTED' })}>
                <X /> Reject
              </Button>
            )}
            {c.row.original.canCancel && (
              <Button size="sm" variant="ghost" onClick={() => setAction({ r: c.row.original, kind: 'CANCEL' })}>
                <Ban /> Cancel
              </Button>
            )}
          </div>
        ),
      },
    ],
    [],
  );
  return (
    <div className="space-y-3">
      <DataTable
        endpoint="/leave-encashments"
        queryKey={['hr', 'leave-encashments']}
        columns={columns}
        params={{ status: status || undefined, mine: mine ? 'true' : undefined }}
        searchPlaceholder="Employee…"
        emptyTitle="No leave encashments"
        emptyDescription="Encashments appear here once HR requests one."
        toolbar={
          <>
            <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
              <option value="">All statuses</option>
              {LEAVE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {LEAVE_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            {canAny('employees:view') && (
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={mine} onCheckedChange={setMine} aria-label="Only my encashments" /> Only mine
              </label>
            )}
            {canRequest && (
              <Button variant="outline" onClick={() => setOpen(true)}>
                <Plus /> Encash leave
              </Button>
            )}
          </>
        }
      />
      <EncashDialog open={open} onOpenChange={setOpen} />
      <ActionDialog action={action} onClose={() => setAction(null)} />
    </div>
  );
}
