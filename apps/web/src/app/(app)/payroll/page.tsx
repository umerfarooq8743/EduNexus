'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { PAY_COMPONENT_TYPES, PAY_COMPONENT_TYPE_LABELS, PAYROLL_STATUSES, PAYROLL_STATUS_LABELS, periodLabel, type PayComponentType } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Input, Label, NativeSelect, Switch, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { Money, monthOf } from '@/features/fees/shared';
import { PayrollStatusBadge, personName } from '@/features/hr/shared';
import { BonusesTab } from '@/features/hr/bonuses';
import { LoansTab, PayrollSetupTab } from '@/features/hr/payroll-extras';
import type { PayComponent, PayrollRun } from '@/features/hr/types';

function NewRunDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('payroll:create');
  const init = () => ({ campusId: preferred, period: monthOf(0), note: '' });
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
      const run = await api.post<PayrollRun>('/payroll-runs', { campusId: v.campusId || preferred, period: v.period, note: v.note.trim() || null });
      toast.success(`Payroll ${run.number} prepared · ${run.employeeCount} employees`);
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
      router.push(`/payroll/${run.id}`);
    } catch (e) {
      toast.error(errorText(e, 'Could not prepare the payroll.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Prepare payroll</DialogTitle>
          <DialogDescription>Payslips are calculated from each employee’s current salary, unpaid leave and absences, approved overtime, income tax and loans. Someone else finalizes it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {allowed.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="pr-campus">Campus</Label>
              <NativeSelect id="pr-campus" value={v.campusId || preferred} onChange={(e) => setV({ ...v, campusId: e.target.value })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="pr-period">Month</Label>
            <Input id="pr-period" type="month" value={v.period} max={monthOf(0)} onChange={(e) => setV({ ...v, period: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pr-note">Note (optional)</Label>
            <Textarea id="pr-note" rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.period || !(v.campusId || preferred)}>
            Prepare payroll
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ComponentDialog({ component, open, onOpenChange }: { component: PayComponent | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const init = () => ({
    name: component?.name ?? '',
    code: component?.code ?? '',
    type: component?.type ?? 'EARNING',
    sortOrder: String(component?.sortOrder ?? 0),
    isTaxable: component?.isTaxable ?? true,
    isIncomeTax: component?.isIncomeTax ?? false,
    isActive: component?.isActive ?? true,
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
      const body = { name: v.name, code: v.code, type: v.type, sortOrder: Number(v.sortOrder) || 0, isTaxable: v.isTaxable, isIncomeTax: v.type === 'DEDUCTION' && v.isIncomeTax };
      if (component) await api.patch(`/pay-components/${component.id}`, { ...body, isActive: v.isActive });
      else await api.post('/pay-components', body);
      toast.success(component ? 'Pay component updated' : 'Pay component added');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the pay component.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{component ? 'Edit pay component' : 'Add a pay component'}</DialogTitle>
          <DialogDescription>Allowances add to gross pay; deductions are withheld from it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="pc-name">Name</Label>
            <Input id="pc-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pc-code">Code</Label>
            <Input id="pc-code" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pc-type">Type</Label>
            <NativeSelect id="pc-type" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as PayComponentType })}>
              {PAY_COMPONENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PAY_COMPONENT_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pc-order">Display order</Label>
            <Input id="pc-order" type="number" min="0" max="999" value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: e.target.value })} />
          </div>
          {v.type === 'EARNING' ? (
            <div className="flex items-center gap-2 pt-6">
              <Switch id="pc-taxable" checked={v.isTaxable} onCheckedChange={(c) => setV({ ...v, isTaxable: c })} />
              <Label htmlFor="pc-taxable">Taxable</Label>
            </div>
          ) : (
            <div className="flex items-center gap-2 pt-6">
              <Switch id="pc-tax" checked={v.isIncomeTax} onCheckedChange={(c) => setV({ ...v, isIncomeTax: c })} />
              <Label htmlFor="pc-tax">This is income tax</Label>
            </div>
          )}
          {component && (
            <div className="flex items-center gap-2">
              <Switch id="pc-active" checked={v.isActive} onCheckedChange={(c) => setV({ ...v, isActive: c })} />
              <Label htmlFor="pc-active">Active</Label>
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

function ComponentsTab() {
  const { canAny } = useSession();
  const canConfigure = canAny('payroll:configure');
  const [editing, setEditing] = useState<PayComponent | null>(null);
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<PayComponent>[]>(
    () => [
      { id: 'name', header: 'Component', meta: { sortField: 'name' }, cell: (c) => <span className="font-medium">{c.row.original.name}</span> },
      { id: 'code', header: 'Code', cell: (c) => c.row.original.code },
      { id: 'type', header: 'Type', cell: (c) => (c.row.original.type === 'EARNING' ? <Badge variant="success">Allowance</Badge> : <Badge variant="warning">Deduction</Badge>) },
      {
        id: 'tax',
        header: 'Tax',
        meta: { className: 'hidden md:table-cell' },
        cell: (c) => (c.row.original.isIncomeTax ? 'Income tax' : c.row.original.type === 'DEDUCTION' ? '—' : c.row.original.isTaxable ? 'Taxable' : 'Not taxable'),
      },
      { id: 'active', header: 'Status', cell: (c) => (c.row.original.isActive ? 'Active' : <Badge variant="muted">Inactive</Badge>) },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canConfigure && (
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
    [canConfigure],
  );
  return (
    <div className="space-y-3">
      {canConfigure && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add pay component
          </Button>
        </div>
      )}
      <DataTable endpoint="/pay-components" queryKey={['hr', 'pay-components']} columns={columns} searchPlaceholder="Component…" emptyTitle="No pay components" />
      <ComponentDialog component={editing} open={open} onOpenChange={setOpen} />
    </div>
  );
}

export default function PayrollPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const columns = useMemo<AppColumnDef<PayrollRun>[]>(
    () => [
      {
        id: 'number',
        header: 'Payroll',
        meta: { sortField: 'period' },
        cell: (c) => (
          <div>
            <p className="font-medium">{periodLabel(c.row.original.period)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.number}</p>
          </div>
        ),
      },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.campus.name },
      { id: 'employees', header: 'Employees', meta: { className: 'text-right' }, cell: (c) => <span className="tabular-nums">{c.row.original.employeeCount}</span> },
      { id: 'net', header: 'Net pay', meta: { className: 'text-right' }, cell: (c) => <Money value={c.row.original.netTotal} /> },
      {
        id: 'status',
        header: 'Status',
        cell: (c) => (
          <div className="space-y-0.5">
            <PayrollStatusBadge status={c.row.original.status} />
            <p className="hidden text-xs text-muted-foreground sm:block">Prepared by {personName(c.row.original.createdBy)}</p>
          </div>
        ),
      },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Payroll"
        description="Monthly payroll: prepare, check, finalize and pay salaries."
        actions={
          canAny('payroll:create') && (
            <Button onClick={() => setOpen(true)}>
              <Plus /> Prepare payroll
            </Button>
          )
        }
      />
      <Tabs defaultValue="runs">
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="runs">Payroll runs</TabsTrigger>
          <TabsTrigger value="bonuses">Bonuses</TabsTrigger>
          <TabsTrigger value="loans">Loans</TabsTrigger>
          <TabsTrigger value="components">Pay components</TabsTrigger>
          <TabsTrigger value="setup">Tax and rates</TabsTrigger>
        </TabsList>
        <TabsContent value="runs">
          <DataTable
            endpoint="/payroll-runs"
            queryKey={['hr', 'payroll-runs']}
            columns={columns}
            params={{ status: status || undefined }}
            searchPlaceholder="Payroll number…"
            emptyTitle="No payroll yet"
            emptyDescription="Prepare a payroll to calculate this month’s payslips."
            onRowClick={(r) => router.push(`/payroll/${r.id}`)}
            toolbar={
              <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
                <option value="">All statuses</option>
                {PAYROLL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {PAYROLL_STATUS_LABELS[s]}
                  </option>
                ))}
              </NativeSelect>
            }
          />
        </TabsContent>
        <TabsContent value="components">
          <ComponentsTab />
        </TabsContent>
        <TabsContent value="bonuses">
          <BonusesTab />
        </TabsContent>
        <TabsContent value="loans">
          <LoansTab />
        </TabsContent>
        <TabsContent value="setup">
          <PayrollSetupTab />
        </TabsContent>
      </Tabs>
      <NewRunDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
