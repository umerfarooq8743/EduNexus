'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Badge, Card, CardContent } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import type { AppColumnDef } from '@/components/data-table';
import { todayLocal } from '@/features/fees/shared';
import { LeaveStatusBadge, personName } from '@/features/hr/shared';
import type { EmployeeRow, LeaveBalances, LeaveRequest, LeaveType } from '@/features/hr/types';

function useLeaveTypes(enabled = true) {
  return useQuery({ queryKey: ['hr', 'leave-types', 'active'], queryFn: () => api.get<{ items: LeaveType[] }>('/leave-types', { isActive: true, pageSize: 100 }), enabled });
}

/** Apply for leave: for yourself, or (HR) for an employee. */
export function ApplyDialog({ open, onOpenChange, forOthers }: { open: boolean; onOpenChange: (o: boolean) => void; forOthers: boolean }) {
  const queryClient = useQueryClient();
  const types = useLeaveTypes(open);
  const init = () => ({ employee: null as EmployeeRow | null, leaveTypeId: '', startDate: todayLocal(), endDate: todayLocal(), reason: '' });
  const [v, setV] = useState(init);
  const [search, setSearch] = useState('');
  const term = useDebounced(search, 300);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) {
      setV(init());
      setSearch('');
    }
  }
  const results = useQuery({
    queryKey: ['hr', 'employee-picker', term],
    queryFn: () => api.get<{ items: EmployeeRow[] }>('/employees', { search: term, status: 'ACTIVE', pageSize: 8 }),
    enabled: forOthers && open && term.trim().length >= 2 && !v.employee,
  });
  const save = async () => {
    setBusy(true);
    try {
      const res = await api.post<LeaveRequest>('/leave-requests', { employeeId: v.employee?.id ?? null, leaveTypeId: v.leaveTypeId, startDate: v.startDate, endDate: v.endDate, reason: v.reason });
      toast.success(`Leave requested · ${res.days} working day${res.days === 1 ? '' : 's'}`);
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not request leave.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Apply for leave</DialogTitle>
          <DialogDescription>Weekly days off and holidays aren’t counted. Someone other than the employee approves the request.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {forOthers && (
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="lv-employee">Employee</Label>
              {v.employee ? (
                <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                  <span>
                    {personName(v.employee)} <span className="text-muted-foreground">· {v.employee.employeeNumber}</span>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setV({ ...v, employee: null })}>
                    Change
                  </Button>
                </div>
              ) : (
                <>
                  <Input id="lv-employee" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Leave empty to apply for yourself" autoComplete="off" />
                  {(results.data?.items ?? []).length > 0 && (
                    <ul className="max-h-40 overflow-y-auto rounded-md border text-sm" role="listbox" aria-label="Matching employees">
                      {results.data!.items.map((e) => (
                        <li key={e.id}>
                          <button type="button" role="option" aria-selected={false} className="w-full px-3 py-2 text-left hover:bg-accent" onClick={() => setV({ ...v, employee: e })}>
                            {personName(e)} <span className="text-muted-foreground">· {e.employeeNumber}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="lv-type">Leave type</Label>
            <NativeSelect id="lv-type" value={v.leaveTypeId} onChange={(e) => setV({ ...v, leaveTypeId: e.target.value })}>
              <option value="">Choose…</option>
              {(types.data?.items ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.isPaid ? '' : ' (unpaid)'}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lv-start">First day</Label>
            <Input id="lv-start" type="date" value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value, endDate: e.target.value > v.endDate ? e.target.value : v.endDate })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lv-end">Last day</Label>
            <Input id="lv-end" type="date" value={v.endDate} min={v.startDate} onChange={(e) => setV({ ...v, endDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="lv-reason">Reason</Label>
            <Textarea id="lv-reason" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.leaveTypeId || v.reason.trim().length < 5}>
            Submit request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type LeaveAction = { r: LeaveRequest; kind: 'APPROVED' | 'REJECTED' | 'CANCEL' };

export function LeaveActionDialog({ action, onClose }: { action: LeaveAction | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const verb = action?.kind === 'APPROVED' ? 'Approve' : action?.kind === 'REJECTED' ? 'Reject' : 'Cancel';
  const needsReason = action?.kind !== 'APPROVED';
  const close = () => {
    onClose();
    setNote('');
  };
  const run = async () => {
    if (!action) return;
    setBusy(true);
    try {
      if (action.kind === 'CANCEL') await api.post(`/leave-requests/${action.r.id}/cancel`, { reason: note.trim() });
      else await api.post(`/leave-requests/${action.r.id}/decision`, { decision: action.kind, note: note.trim() || null });
      toast.success(action.kind === 'APPROVED' ? 'Leave approved' : action.kind === 'REJECTED' ? 'Leave rejected' : 'Leave cancelled');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      close();
    } catch (e) {
      toast.error(errorText(e, 'Could not update the request.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={action !== null} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{action?.kind === 'CANCEL' ? 'Cancel this leave?' : `${verb} this leave?`}</DialogTitle>
          <DialogDescription>
            {action ? `${personName(action.r.employee)} · ${action.r.leaveType.name} · ${formatDate(action.r.startDate)} – ${formatDate(action.r.endDate)} (${action.r.days} day${action.r.days === 1 ? '' : 's'})` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="lv-note">{needsReason ? 'Reason' : 'Note (optional)'}</Label>
          <Textarea id="lv-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Back
          </Button>
          <Button variant={action?.kind === 'APPROVED' ? 'default' : 'destructive'} loading={busy} disabled={needsReason && note.trim().length < 5} onClick={() => void run()}>
            {action?.kind === 'CANCEL' ? 'Cancel leave' : verb}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function useLeaveColumns(setAction: (a: LeaveAction) => void) {
  return useMemo<AppColumnDef<LeaveRequest>[]>(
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
        id: 'leave',
        header: 'Leave',
        meta: { sortField: 'startDate' },
        cell: (c) => (
          <div>
            <p className="text-sm">
              {c.row.original.leaveType.name} · {c.row.original.days} day{c.row.original.days === 1 ? '' : 's'}
              {!c.row.original.leaveType.isPaid && (
                <Badge variant="muted" className="ml-1">
                  Unpaid
                </Badge>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatDate(c.row.original.startDate)} – {formatDate(c.row.original.endDate)}
            </p>
          </div>
        ),
      },
      { id: 'reason', header: 'Reason', meta: { className: 'hidden md:table-cell max-w-xs' }, cell: (c) => <span className="line-clamp-2 text-sm">{c.row.original.reason}</span> },
      {
        id: 'status',
        header: 'Status',
        cell: (c) => {
          const r = c.row.original;
          const by = r.decidedBy ?? r.cancelledBy;
          return (
            <div className="space-y-0.5">
              <LeaveStatusBadge status={r.status} />
              {by && (
                <p className="text-xs text-muted-foreground">
                  {personName(by)}
                  {r.decisionNote || r.cancelReason ? `: ${r.cancelReason ?? r.decisionNote}` : ''}
                </p>
              )}
            </div>
          );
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
    [setAction],
  );
}

export function Balances() {
  const q = useQuery({ queryKey: ['hr', 'leave-balances', 'me'], queryFn: () => api.get<LeaveBalances>('/leave-requests/balances') });
  if (!q.data?.employee) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {q.data.items.map((b) => (
        <Card key={b.leaveType.id}>
          <CardContent className="p-4">
            <p className="text-sm text-muted-foreground">{b.leaveType.name}</p>
            <p className="text-2xl font-semibold tabular-nums">{b.remaining ?? '∞'}</p>
            <p className="text-xs text-muted-foreground">
              {b.allowed ? `of ${b.allowed} days left` : 'no annual limit'} · {b.approved} taken{b.pending ? ` · ${b.pending} pending` : ''}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
