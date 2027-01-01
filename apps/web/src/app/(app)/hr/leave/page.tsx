'use client';

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { LEAVE_STATUSES, LEAVE_STATUS_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Input, Label, NativeSelect, Switch } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { EncashmentsTab } from '@/features/hr/encashment';
import { ApplyDialog, Balances, LeaveActionDialog, useLeaveColumns, type LeaveAction } from '@/features/hr/leave';
import type { LeaveType } from '@/features/hr/types';

function TypeDialog({ type, open, onOpenChange }: { type: LeaveType | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const init = () => ({
    name: type?.name ?? '',
    code: type?.code ?? '',
    daysPerYear: String(type?.daysPerYear ?? 10),
    carryForwardDays: String(type?.carryForwardDays ?? 0),
    isPaid: type?.isPaid ?? true,
    isActive: type?.isActive ?? true,
    allowsEncashment: type?.allowsEncashment ?? false,
    maxEncashDays: type?.maxEncashDays ? String(type.maxEncashDays) : '',
  });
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
      const body = {
        name: v.name,
        code: v.code,
        daysPerYear: Number(v.daysPerYear),
        carryForwardDays: Number(v.carryForwardDays),
        isPaid: v.isPaid,
        allowsEncashment: v.allowsEncashment,
        maxEncashDays: v.allowsEncashment && v.maxEncashDays ? Number(v.maxEncashDays) : null,
      };
      if (type) await api.patch(`/leave-types/${type.id}`, { ...body, isActive: v.isActive });
      else await api.post('/leave-types', body);
      toast.success(type ? 'Leave type updated' : 'Leave type added');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the leave type.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{type ? 'Edit leave type' : 'Add a leave type'}</DialogTitle>
          <DialogDescription>Allowances are per calendar year. Use 0 for no annual limit.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="lt-name">Name</Label>
            <Input id="lt-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lt-code">Code</Label>
            <Input id="lt-code" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lt-days">Days per year</Label>
            <Input id="lt-days" type="number" min="0" max="365" value={v.daysPerYear} onChange={(e) => setV({ ...v, daysPerYear: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lt-carry">Carried to next year (max)</Label>
            <Input id="lt-carry" type="number" min="0" max={v.daysPerYear} value={v.carryForwardDays} onChange={(e) => setV({ ...v, carryForwardDays: e.target.value })} />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="lt-paid" checked={v.isPaid} onCheckedChange={(c) => setV({ ...v, isPaid: c })} />
            <Label htmlFor="lt-paid">Paid leave</Label>
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch id="lt-encash" checked={v.allowsEncashment} disabled={!v.isPaid || Number(v.daysPerYear) === 0} onCheckedChange={(c) => setV({ ...v, allowsEncashment: c })} />
            <Label htmlFor="lt-encash">Unused days can be encashed (paid leave with a yearly allowance)</Label>
          </div>
          {v.allowsEncashment && (
            <div className="grid gap-1.5">
              <Label htmlFor="lt-maxenc">Most days encashed a year</Label>
              <Input id="lt-maxenc" type="number" min="1" max={v.daysPerYear} placeholder="No limit" value={v.maxEncashDays} onChange={(e) => setV({ ...v, maxEncashDays: e.target.value })} />
            </div>
          )}
          {type && (
            <div className="flex items-center gap-2">
              <Switch id="lt-active" checked={v.isActive} onCheckedChange={(c) => setV({ ...v, isActive: c })} />
              <Label htmlFor="lt-active">Active</Label>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.name.trim() || !v.code.trim()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TypesTab() {
  const { canAny } = useSession();
  const [editing, setEditing] = useState<LeaveType | null>(null);
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<LeaveType>[]>(
    () => [
      { id: 'name', header: 'Leave type', meta: { sortField: 'name' }, cell: (c) => <span className="font-medium">{c.row.original.name}</span> },
      { id: 'code', header: 'Code', cell: (c) => c.row.original.code },
      { id: 'days', header: 'Days per year', meta: { sortField: 'daysPerYear' }, cell: (c) => c.row.original.daysPerYear || 'No limit' },
      { id: 'carry', header: 'Carried forward', meta: { className: 'hidden md:table-cell' }, cell: (c) => (c.row.original.carryForwardDays ? `Up to ${c.row.original.carryForwardDays}` : 'None') },
      {
        id: 'paid',
        header: 'Pay',
        cell: (c) => (c.row.original.isPaid ? 'Paid' : <Badge variant="muted">Unpaid</Badge>),
      },
      {
        id: 'encash',
        header: 'Encashment',
        meta: { className: 'hidden md:table-cell' },
        cell: (c) => (c.row.original.allowsEncashment ? (c.row.original.maxEncashDays ? `Up to ${c.row.original.maxEncashDays} days a year` : 'Allowed') : 'Not allowed'),
      },
      { id: 'active', header: 'Status', cell: (c) => (c.row.original.isActive ? <Badge variant="success">Active</Badge> : <Badge variant="muted">Inactive</Badge>) },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canAny('leave:configure') && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Edit ${c.row.original.name}`}
              onClick={() => {
                setEditing(c.row.original);
                setOpen(true);
              }}
            >
              <Pencil />
            </Button>
          ),
      },
    ],
    [canAny],
  );
  return (
    <div className="space-y-3">
      {canAny('leave:configure') && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add leave type
          </Button>
        </div>
      )}
      <DataTable endpoint="/leave-types" queryKey={['hr', 'leave-types']} columns={columns} searchPlaceholder="Leave type…" emptyTitle="No leave types" />
      <TypeDialog type={editing} open={open} onOpenChange={setOpen} />
    </div>
  );
}

export default function LeavePage() {
  const { canAny } = useSession();
  const [status, setStatus] = useState('PENDING');
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<LeaveAction | null>(null);
  const columns = useLeaveColumns(setAction);
  const forOthers = canAny('employees:view');
  return (
    <>
      <PageHeader
        title="Leave"
        description="Leave requests, approvals and allowances."
        actions={
          canAny('leave:create') && (
            <Button onClick={() => setOpen(true)}>
              <CalendarPlus /> Apply for leave
            </Button>
          )
        }
      />
      <Tabs defaultValue="requests">
        <TabsList>
          <TabsTrigger value="requests">Requests</TabsTrigger>
          <TabsTrigger value="encashments">Encashments</TabsTrigger>
          <TabsTrigger value="types">Leave types</TabsTrigger>
        </TabsList>
        <TabsContent value="requests" className="space-y-4">
          <Balances />
          <DataTable
            endpoint="/leave-requests"
            queryKey={['hr', 'leave']}
            columns={columns}
            params={{ status: status || undefined, mine: mine ? 'true' : undefined }}
            searchPlaceholder="Employee or reason…"
            emptyTitle="No leave requests"
            emptyDescription="Requests appear here once someone applies."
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
                {forOthers && (
                  <label className="flex items-center gap-2 text-sm">
                    <Switch checked={mine} onCheckedChange={setMine} aria-label="Only my requests" /> Only mine
                  </label>
                )}
              </>
            }
          />
        </TabsContent>
        <TabsContent value="encashments">
          <EncashmentsTab />
        </TabsContent>
        <TabsContent value="types">
          <TypesTab />
        </TabsContent>
      </Tabs>
      <ApplyDialog open={open} onOpenChange={setOpen} forOthers={forOthers} />
      <LeaveActionDialog action={action} onClose={() => setAction(null)} />
    </>
  );
}
