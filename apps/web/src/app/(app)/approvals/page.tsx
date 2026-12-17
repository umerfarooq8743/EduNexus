'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { APPROVAL_STATUS_LABELS, APPROVAL_STATUSES, type ApprovalStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { Money } from '@/features/fees/shared';
import { ApprovalStatusBadge } from '@/features/workflows/shared';
import type { ApprovalRow, RequestType } from '@/features/workflows/types';

function NewRequestDialog({ open, onOpenChange, types }: { open: boolean; onOpenChange: (o: boolean) => void; types: RequestType[] }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { campuses } = useSession();
  const init = () => ({ definitionId: types[0]?.id ?? '', campusId: types[0]?.campusIds[0] ?? '', title: '', details: '', amount: '' });
  const [v, setV] = useState(init);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  const type = types.find((t) => t.id === v.definitionId);
  const campusOptions = campuses.filter((c) => type?.campusIds.includes(c.id));
  const amount = v.amount === '' ? null : Number(v.amount);
  const route = type?.steps.filter((s) => s.minAmount == null || (amount != null && amount >= s.minAmount)) ?? [];

  const save = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ id: string; number: string }>('/approvals', {
        definitionId: v.definitionId,
        campusId: v.campusId,
        title: v.title.trim(),
        details: v.details.trim() || null,
        amount: type?.usesAmount ? amount : null,
      });
      toast.success(`Request ${res.number} submitted`);
      await queryClient.invalidateQueries({ queryKey: ['approvals'] });
      onOpenChange(false);
      router.push(`/approvals/${res.id}`);
    } catch (e) {
      toast.error(errorText(e, 'Could not submit the request.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New request</DialogTitle>
          <DialogDescription>Your request goes to each approver in turn. You can follow it here and cancel it while it’s waiting.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="ar-type">Type</Label>
            <NativeSelect
              id="ar-type"
              value={v.definitionId}
              onChange={(e) => {
                const t = types.find((x) => x.id === e.target.value);
                setV({ ...v, definitionId: e.target.value, campusId: t?.campusIds.includes(v.campusId) ? v.campusId : (t?.campusIds[0] ?? '') });
              }}
            >
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
            {type?.description && <p className="text-xs text-muted-foreground">{type.description}</p>}
          </div>
          {campusOptions.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="ar-campus">Campus</Label>
              <NativeSelect id="ar-campus" value={v.campusId} onChange={(e) => setV({ ...v, campusId: e.target.value })}>
                {campusOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="ar-title">Title</Label>
            <Input id="ar-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="What do you need approved?" />
          </div>
          {type?.usesAmount && (
            <div className="grid gap-1.5">
              <Label htmlFor="ar-amount">Amount</Label>
              <Input id="ar-amount" type="number" min={0} value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="ar-details">Details (optional)</Label>
            <Textarea id="ar-details" rows={3} value={v.details} onChange={(e) => setV({ ...v, details: e.target.value })} />
          </div>
          {route.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Goes to: <span className="text-foreground">{route.map((s) => `${s.name} (${s.roleName})`).join(' → ')}</span>
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy || !v.definitionId || !v.campusId || !v.title.trim() || (!!type?.usesAmount && v.amount === '')}>
            {busy ? 'Submitting…' : 'Submit request'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useColumns(box: 'inbox' | 'mine' | 'all'): AppColumnDef<ApprovalRow>[] {
  return useMemo(
    () => [
      {
        id: 'title',
        header: 'Request',
        meta: { sortField: box === 'inbox' ? undefined : 'title' },
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.title}</p>
            <p className="text-xs text-muted-foreground">
              {row.original.number} · {row.original.type}
            </p>
          </div>
        ),
      },
      ...(box === 'mine'
        ? []
        : [{ id: 'by', header: 'Requested by', meta: { className: 'hidden md:table-cell' }, cell: ({ row }) => row.original.requestedBy.name } satisfies AppColumnDef<ApprovalRow>]),
      { id: 'amount', header: 'Amount', meta: { className: 'hidden lg:table-cell' }, cell: ({ row }) => (row.original.amount === null ? '—' : <Money value={row.original.amount} />) },
      {
        id: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <ApprovalStatusBadge status={row.original.status} />
            {row.original.waitingFor && (
              <p className="text-xs text-muted-foreground">
                Step {row.original.step} of {row.original.stepCount}: {row.original.waitingFor.step}
              </p>
            )}
          </div>
        ),
      },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden xl:table-cell' }, cell: ({ row }) => row.original.campus.name },
      { id: 'submitted', header: 'Submitted', meta: { sortField: box === 'inbox' ? undefined : 'submittedAt', className: 'hidden md:table-cell' }, cell: ({ row }) => formatDate(row.original.submittedAt) },
    ],
    [box],
  );
}

function Box({ box }: { box: 'inbox' | 'mine' | 'all' }) {
  const router = useRouter();
  const columns = useColumns(box);
  const [status, setStatus] = useState<ApprovalStatus | ''>('');
  return (
    <DataTable<ApprovalRow>
      endpoint="/approvals"
      queryKey={['approvals', box]}
      columns={columns}
      params={{ box, status: box === 'inbox' ? undefined : status || undefined }}
      searchPlaceholder="Search by title or number…"
      emptyTitle={box === 'inbox' ? 'Nothing waiting for you' : 'No requests yet'}
      onRowClick={(r) => router.push(`/approvals/${r.id}`)}
      toolbar={
        box === 'inbox' ? undefined : (
          <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as ApprovalStatus | '')} className="w-48">
            <option value="">All statuses</option>
            {APPROVAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {APPROVAL_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        )
      }
    />
  );
}

export default function ApprovalsPage() {
  const { canAny } = useSession();
  const [open, setOpen] = useState(false);
  const types = useQuery({ queryKey: ['approvals', 'types'], queryFn: () => api.get<RequestType[]>('/approvals/types') });
  const approver = canAny('approvals:approve') || canAny('approvals:reject');
  return (
    <div>
      <PageHeader
        title="Approvals"
        description="Requests that need sign-off, and the ones you’ve sent."
        actions={
          (types.data?.length ?? 0) > 0 && (
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" /> New request
            </Button>
          )
        }
      />
      <Tabs defaultValue={approver ? 'inbox' : 'mine'}>
        <TabsList>
          {approver && <TabsTrigger value="inbox">Waiting for me</TabsTrigger>}
          <TabsTrigger value="mine">My requests</TabsTrigger>
          {canAny('approvals:view') && <TabsTrigger value="all">All requests</TabsTrigger>}
        </TabsList>
        {approver && (
          <TabsContent value="inbox" className="mt-4">
            <Box box="inbox" />
          </TabsContent>
        )}
        <TabsContent value="mine" className="mt-4">
          <Box box="mine" />
        </TabsContent>
        {canAny('approvals:view') && (
          <TabsContent value="all" className="mt-4">
            <Box box="all" />
          </TabsContent>
        )}
      </Tabs>
      {types.data && <NewRequestDialog open={open} onOpenChange={setOpen} types={types.data} />}
    </div>
  );
}
