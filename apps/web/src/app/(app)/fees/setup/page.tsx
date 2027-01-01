'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { FEE_FREQUENCIES, FEE_FREQUENCY_LABELS, type FeeFrequency } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Input, Label, NativeSelect, Switch } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { Money, useFeeOptions } from '@/features/fees/shared';
import type { FeeHead, FeeStructure, IncomeAccountOption } from '@/features/fees/types';

function HeadDialog({ head, open, onOpenChange }: { head: FeeHead | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const initial = () => ({ name: head?.name ?? '', code: head?.code ?? '', defaultFrequency: head?.defaultFrequency ?? ('MONTHLY'), sortOrder: String(head?.sortOrder ?? 0), isActive: head?.isActive ?? true, incomeAccountId: head?.incomeAccountId ?? '' });
  const accounts = useQuery({ queryKey: ['fees', 'income-accounts'], queryFn: () => api.get<{ items: IncomeAccountOption[] }>('/fee-heads/income-accounts'), enabled: open, staleTime: 60_000 });
  const [v, setV] = useState(initial);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const formKey = `${open}-${head?.id ?? 'new'}`;
  if (formKey !== key) {
    setKey(formKey);
    setV(initial());
  }
  const save = async () => {
    setBusy(true);
    try {
      const incomeAccountId = v.incomeAccountId || null;
      if (head) await api.patch(`/fee-heads/${head.id}`, { ...v, incomeAccountId });
      else await api.post('/fee-heads', { name: v.name, code: v.code, defaultFrequency: v.defaultFrequency, sortOrder: v.sortOrder, incomeAccountId });
      toast.success(head ? 'Fee head updated' : 'Fee head added');
      await queryClient.invalidateQueries({ queryKey: ['fees'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the fee head.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{head ? 'Edit fee head' : 'New fee head'}</DialogTitle>
          <DialogDescription>Fee heads are the kinds of fee you charge, shared by every campus.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="fh-name">Name</Label>
            <Input id="fh-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Tuition fee" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="fh-code">Code</Label>
            <Input id="fh-code" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} placeholder="TUI" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="fh-order">Order on vouchers</Label>
            <Input id="fh-order" type="number" min={0} value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="fh-freq">Usually charged</Label>
            <NativeSelect id="fh-freq" value={v.defaultFrequency} onChange={(e) => setV({ ...v, defaultFrequency: e.target.value as FeeFrequency })}>
              {FEE_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {FEE_FREQUENCY_LABELS[f]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="fh-income">Income account</Label>
            <NativeSelect id="fh-income" value={v.incomeAccountId} onChange={(e) => setV({ ...v, incomeAccountId: e.target.value })}>
              <option value="">Fee income (default)</option>
              {(accounts.data?.items ?? [])
                .filter((a) => !a.isDefault)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.name}
                  </option>
                ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">Where this fee is credited in the books. Applies to vouchers issued from now on; issued vouchers keep their account.</p>
          </div>
          {head && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Switch checked={v.isActive} onCheckedChange={(c) => setV({ ...v, isActive: c })} /> Active
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!v.name.trim() || !v.code.trim()}>
            {head ? 'Save' : 'Add fee head'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ItemDraft = { feeHeadId: string; amount: string; frequency: FeeFrequency };

function StructureDialog({ structure, open, onOpenChange }: { structure: FeeStructure | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const options = useFeeOptions(open);
  const { allowed, preferred } = useCampusesWith('fees:configure');
  const currentYear = options.data?.academicYears.find((y) => y.isCurrent)?.id ?? '';
  const initial = () => ({
    campusId: structure?.campusId ?? preferred,
    academicYearId: structure?.academicYearId ?? '',
    classId: structure?.classId ?? '',
    name: structure?.name ?? '',
    dueDay: String(structure?.dueDay ?? 10),
    lateFee: String(structure?.lateFee ?? 0),
    isActive: structure?.isActive ?? true,
    items: structure?.items.map((i) => ({ feeHeadId: i.feeHeadId, amount: String(i.amount), frequency: i.frequency })) ?? ([{ feeHeadId: '', amount: '', frequency: 'MONTHLY' }] as ItemDraft[]),
  });
  const [v, setV] = useState(initial);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const formKey = `${open}-${structure?.id ?? 'new'}`;
  if (formKey !== key) {
    setKey(formKey);
    setV(initial());
  }
  const heads = options.data?.feeHeads ?? [];
  const classes = (options.data?.classes ?? []).filter((c) => c.campusId === v.campusId);
  const setItem = (i: number, patch: Partial<ItemDraft>) => setV({ ...v, items: v.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  const total = v.items.filter((i) => i.frequency === 'MONTHLY').reduce((t, i) => t + (Number(i.amount) || 0), 0);
  const save = async () => {
    setBusy(true);
    try {
      const items = v.items.filter((i) => i.feeHeadId);
      if (structure) await api.patch(`/fee-structures/${structure.id}`, { name: v.name, dueDay: v.dueDay, lateFee: v.lateFee, isActive: v.isActive, items });
      else await api.post('/fee-structures', { campusId: v.campusId, academicYearId: v.academicYearId || currentYear, classId: v.classId, name: v.name, dueDay: v.dueDay, lateFee: v.lateFee, items });
      toast.success(structure ? 'Fee structure updated' : 'Fee structure created', { description: 'Changes apply to vouchers generated from now on.' });
      await queryClient.invalidateQueries({ queryKey: ['fees'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the fee structure.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{structure ? `Edit ${structure.name}` : 'New fee structure'}</DialogTitle>
          <DialogDescription>The fees one class pays in an academic year. Issued vouchers keep their own copy, so edits never change them.</DialogDescription>
        </DialogHeader>
        {heads.length === 0 && options.data && <Alert variant="warning">Add fee heads first.</Alert>}
        <div className="grid gap-4 sm:grid-cols-3">
          {!structure && allowed.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="fs-campus">Campus</Label>
              <NativeSelect id="fs-campus" value={v.campusId} onChange={(e) => setV({ ...v, campusId: e.target.value, classId: '' })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {!structure && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="fs-year">Academic year</Label>
                <NativeSelect id="fs-year" value={v.academicYearId || currentYear} onChange={(e) => setV({ ...v, academicYearId: e.target.value })}>
                  {(options.data?.academicYears ?? []).map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                      {y.isCurrent ? ' (current)' : ''}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="fs-class">Class</Label>
                <NativeSelect
                  id="fs-class"
                  value={v.classId}
                  onChange={(e) => {
                    const cls = classes.find((c) => c.id === e.target.value);
                    setV({ ...v, classId: e.target.value, name: v.name || (cls ? `${cls.name} fees` : '') });
                  }}
                >
                  <option value="">Choose a class</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </>
          )}
          <div className="grid gap-1.5 sm:col-span-3">
            <Label htmlFor="fs-name">Name</Label>
            <Input id="fs-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="fs-due">Due day of month</Label>
            <Input id="fs-due" type="number" min={1} max={28} value={v.dueDay} onChange={(e) => setV({ ...v, dueDay: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="fs-late">Late fee</Label>
            <Input id="fs-late" inputMode="decimal" value={v.lateFee} onChange={(e) => setV({ ...v, lateFee: e.target.value })} />
          </div>
          {structure && (
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <Switch checked={v.isActive} onCheckedChange={(c) => setV({ ...v, isActive: c })} /> Active
            </label>
          )}
        </div>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Fees</legend>
          {v.items.map((it, i) => (
            <div key={i} className="grid grid-cols-[1fr_8rem_11rem_auto] items-center gap-2">
              <NativeSelect
                aria-label={`Fee ${i + 1}`}
                value={it.feeHeadId}
                onChange={(e) => setItem(i, { feeHeadId: e.target.value, frequency: heads.find((h) => h.id === e.target.value)?.defaultFrequency ?? it.frequency })}
              >
                <option value="">Choose a fee head</option>
                {heads.map((h) => (
                  <option key={h.id} value={h.id} disabled={v.items.some((x, j) => j !== i && x.feeHeadId === h.id)}>
                    {h.name}
                  </option>
                ))}
              </NativeSelect>
              <Input aria-label={`Amount for fee ${i + 1}`} inputMode="decimal" value={it.amount} onChange={(e) => setItem(i, { amount: e.target.value })} placeholder="Amount" />
              <NativeSelect aria-label={`Frequency for fee ${i + 1}`} value={it.frequency} onChange={(e) => setItem(i, { frequency: e.target.value as FeeFrequency })}>
                {FEE_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {FEE_FREQUENCY_LABELS[f]}
                  </option>
                ))}
              </NativeSelect>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove fee ${i + 1}`} disabled={v.items.length <= 1} onClick={() => setV({ ...v, items: v.items.filter((_, j) => j !== i) })}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button size="sm" variant="ghost" onClick={() => setV({ ...v, items: [...v.items, { feeHeadId: '', amount: '', frequency: 'MONTHLY' }] })} disabled={v.items.length >= heads.length}>
              <Plus /> Add fee
            </Button>
            <span className="text-sm text-muted-foreground">
              Monthly total <Money value={total} className="font-medium text-foreground" />
            </span>
          </div>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!v.name.trim() || (!structure && !v.classId) || !v.items.some((i) => i.feeHeadId && Number(i.amount) > 0)}>
            {structure ? 'Save' : 'Create structure'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function FeeSetupPage() {
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab') ?? 'structures';
  const { canAny } = useSession();
  const canConfigure = canAny('fees:configure');
  const [head, setHead] = useState<FeeHead | null | undefined>(undefined);
  const [structure, setStructure] = useState<FeeStructure | null | undefined>(undefined);
  const headColumns = useMemo<AppColumnDef<FeeHead>[]>(
    () => [
      { id: 'name', header: 'Fee head', meta: { sortField: 'name' }, cell: (c) => <span className="font-medium">{c.row.original.name}</span> },
      { id: 'code', header: 'Code', meta: { sortField: 'code' }, cell: (c) => <span className="font-mono text-xs">{c.row.original.code}</span> },
      { id: 'freq', header: 'Usually charged', cell: (c) => FEE_FREQUENCY_LABELS[c.row.original.defaultFrequency] },
      {
        id: 'income',
        header: 'Income account',
        meta: { className: 'hidden lg:table-cell' },
        cell: (c) => (c.row.original.incomeAccount ? `${c.row.original.incomeAccount.code} ${c.row.original.incomeAccount.name}` : <span className="text-muted-foreground">Fee income</span>),
      },
      { id: 'used', header: 'Structures', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.usedInStructures },
      { id: 'status', header: 'Status', cell: (c) => (c.row.original.isActive ? <Badge variant="success">Active</Badge> : <Badge variant="muted">Inactive</Badge>) },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canConfigure && (
            <Button size="icon-sm" variant="ghost" aria-label={`Edit ${c.row.original.name}`} onClick={() => setHead(c.row.original)}>
              <Pencil />
            </Button>
          ),
      },
    ],
    [canConfigure],
  );
  const structureColumns = useMemo<AppColumnDef<FeeStructure>[]>(
    () => [
      {
        id: 'name',
        header: 'Structure',
        meta: { sortField: 'name' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.name}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.schoolClass.name} · {c.row.original.academicYear.name} · {c.row.original.campus.name}
            </p>
          </div>
        ),
      },
      {
        id: 'fees',
        header: 'Fees',
        meta: { className: 'hidden lg:table-cell' },
        cell: (c) => <span className="text-sm">{c.row.original.items.map((i) => i.feeHead.name).join(', ')}</span>,
      },
      { id: 'monthly', header: 'Monthly', cell: (c) => <Money value={c.row.original.monthlyTotal} className="font-medium" /> },
      { id: 'due', header: 'Due day', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.dueDay },
      { id: 'late', header: 'Late fee', meta: { className: 'hidden md:table-cell' }, cell: (c) => <Money value={c.row.original.lateFee} /> },
      { id: 'status', header: 'Status', cell: (c) => (c.row.original.isActive ? <Badge variant="success">Active</Badge> : <Badge variant="muted">Inactive</Badge>) },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canConfigure && (
            <Button size="icon-sm" variant="ghost" aria-label={`Edit ${c.row.original.name}`} onClick={() => setStructure(c.row.original)}>
              <Pencil />
            </Button>
          ),
      },
    ],
    [canConfigure],
  );
  return (
    <>
      <PageHeader
        title="Fee setup"
        description="Fee heads and the fee structure of each class. Vouchers are generated from these."
        actions={
          canConfigure && (
            <Button onClick={() => (tab === 'heads' ? setHead(null) : setStructure(null))}>
              <Plus /> {tab === 'heads' ? 'New fee head' : 'New fee structure'}
            </Button>
          )
        }
      />
      <Tabs value={tab} onValueChange={(t) => router.replace(`/fees/setup?tab=${t}`)}>
        <TabsList>
          <TabsTrigger value="structures">Fee structures</TabsTrigger>
          <TabsTrigger value="heads">Fee heads</TabsTrigger>
        </TabsList>
        <TabsContent value="structures" className="mt-4">
          <DataTable
            endpoint="/fee-structures"
            queryKey={['fees', 'structures']}
            columns={structureColumns}
            searchPlaceholder="Search structures or classes…"
            emptyTitle="No fee structures"
            emptyDescription="Create one per class for the academic year."
          />
        </TabsContent>
        <TabsContent value="heads" className="mt-4">
          <DataTable endpoint="/fee-heads" queryKey={['fees', 'heads']} columns={headColumns} searchPlaceholder="Search fee heads…" emptyTitle="No fee heads" emptyDescription="Add tuition, admission and other fees." />
        </TabsContent>
      </Tabs>
      <HeadDialog head={head ?? null} open={head !== undefined} onOpenChange={(o) => !o && setHead(undefined)} />
      <StructureDialog structure={structure ?? null} open={structure !== undefined} onOpenChange={(o) => !o && setStructure(undefined)} />
    </>
  );
}
