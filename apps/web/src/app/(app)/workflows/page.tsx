'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect, Switch, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { WORKFLOW_MODULES, WORKFLOW_MODULE_HAS_AMOUNT, WORKFLOW_MODULE_LABELS, type WorkflowModule } from '@school/shared';
import { Money } from '@/features/fees/shared';
import type { WorkflowDetail, WorkflowRow } from '@/features/workflows/types';

interface StepDraft {
  name: string;
  roleId: string;
  minAmount: string;
}
interface Draft {
  name: string;
  description: string;
  usesAmount: boolean;
  isActive: boolean;
  appliesTo: WorkflowModule | '';
  requesterRoleIds: string[];
  steps: StepDraft[];
}

const empty = (): Draft => ({ name: '', description: '', usesAmount: false, isActive: true, appliesTo: '', requesterRoleIds: [], steps: [{ name: '', roleId: '', minAmount: '' }] });

function WorkflowDialog({ id, open, onOpenChange }: { id: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const roles = useQuery({ queryKey: ['workflows', 'options'], queryFn: () => api.get<{ roles: { id: string; name: string }[] }>('/workflows/options'), enabled: open });
  const detail = useQuery({ queryKey: ['workflows', 'detail', id], queryFn: () => api.get<WorkflowDetail>(`/workflows/${id}`), enabled: open && !!id });
  const [v, setV] = useState<Draft>(empty);
  const [loadedFor, setLoadedFor] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  // Reset the form when the dialog opens for a new or different workflow.
  const target = open ? (id ? (detail.data ? id : undefined) : null) : undefined;
  if (target !== loadedFor) {
    setLoadedFor(target);
    if (target === null) setV(empty());
    if (target && detail.data) {
      const d = detail.data;
      setV({
        name: d.name,
        description: d.description ?? '',
        usesAmount: d.usesAmount,
        isActive: d.isActive,
        appliesTo: d.appliesTo ?? '',
        requesterRoleIds: d.requesterRoleIds,
        steps: d.steps.map((s) => ({ name: s.name, roleId: s.roleId, minAmount: s.minAmount == null ? '' : String(s.minAmount) })),
      });
    }
  }
  const setStep = (i: number, patch: Partial<StepDraft>) => setV({ ...v, steps: v.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  const save = async () => {
    // A workflow attached to a module: who submits comes from the module's permissions; amounts only where records have one.
    const usesAmount = v.usesAmount && (!v.appliesTo || WORKFLOW_MODULE_HAS_AMOUNT[v.appliesTo]);
    const body = {
      name: v.name.trim(),
      description: v.description.trim() || null,
      usesAmount,
      appliesTo: v.appliesTo || null,
      requesterRoleIds: v.appliesTo ? [] : v.requesterRoleIds,
      steps: v.steps.map((s) => ({ name: s.name.trim(), roleId: s.roleId, minAmount: usesAmount && s.minAmount !== '' ? Number(s.minAmount) : null })),
      ...(id ? { isActive: v.isActive } : {}),
    };
    setBusy(true);
    try {
      const res = id ? await api.patch<{ version: number }>(`/workflows/${id}`, body) : await api.post<{ version: number }>('/workflows', body);
      toast.success(id ? (detail.data && res.version > detail.data.version ? `Workflow saved · version ${res.version} published` : 'Workflow saved') : `Workflow “${body.name}” created`);
      await queryClient.invalidateQueries({ queryKey: ['workflows'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the workflow.'));
    } finally {
      setBusy(false);
    }
  };

  const roleOptions = roles.data?.roles ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit workflow' : 'New workflow'}</DialogTitle>
          <DialogDescription>A request type and the people who approve it, in order. Changing the steps publishes a new version; requests already submitted keep theirs.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="wf-name">Name</Label>
            <Input id="wf-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Purchase request" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="wf-desc">Description (optional)</Label>
            <Textarea id="wf-desc" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="wf-applies">Applies to</Label>
            <NativeSelect id="wf-applies" value={v.appliesTo} onChange={(e) => setV({ ...v, appliesTo: e.target.value as WorkflowModule | '' })}>
              <option value="">Requests submitted on the Approvals page</option>
              {WORKFLOW_MODULES.map((m) => (
                <option key={m} value={m}>
                  {WORKFLOW_MODULE_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">
              {v.appliesTo
                ? `Every new ${WORKFLOW_MODULE_LABELS[v.appliesTo].toLowerCase().replace(/s$/, '')} is approved through these steps instead of the module’s own approval. Only one active workflow per module.`
                : 'People submit these requests themselves from the Approvals page.'}
            </p>
          </div>
          {(!v.appliesTo || WORKFLOW_MODULE_HAS_AMOUNT[v.appliesTo]) && (
            <div className="flex items-center justify-between gap-4 rounded-md border p-3">
              <div>
                <Label htmlFor="wf-amount">{v.appliesTo ? 'Use the amount' : 'Requests include an amount'}</Label>
                <p className="text-xs text-muted-foreground">Lets a step apply only from a certain amount.</p>
              </div>
              <Switch id="wf-amount" checked={v.usesAmount} onCheckedChange={(c) => setV({ ...v, usesAmount: c })} />
            </div>
          )}
          {!v.appliesTo && (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Who can submit</legend>
            <p className="text-xs text-muted-foreground">Leave all unticked to let any staff member of a campus submit.</p>
            <div className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-3">
              {roleOptions.map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={v.requesterRoleIds.includes(r.id)}
                    onCheckedChange={(c) => setV({ ...v, requesterRoleIds: c ? [...v.requesterRoleIds, r.id] : v.requesterRoleIds.filter((x) => x !== r.id) })}
                  />
                  {r.name}
                </label>
              ))}
            </div>
          </fieldset>
          )}
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Approval steps</legend>
            {v.steps.map((s, i) => (
              <div key={i}>
                {i > 0 && <ArrowDown className="mx-auto mb-2 size-4 text-muted-foreground" aria-hidden />}
                <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto]">
                  <div className="grid gap-1">
                    <Label htmlFor={`wf-step-${i}`}>Step {i + 1} name</Label>
                    <Input id={`wf-step-${i}`} value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} placeholder="e.g. Principal review" />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor={`wf-role-${i}`}>Approved by</Label>
                    <NativeSelect id={`wf-role-${i}`} value={s.roleId} onChange={(e) => setStep(i, { roleId: e.target.value })}>
                      <option value="">Choose a role</option>
                      {roleOptions.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  <div className="flex items-end">
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} disabled={v.steps.length === 1} onClick={() => setV({ ...v, steps: v.steps.filter((_, j) => j !== i) })}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  {v.usesAmount && (!v.appliesTo || WORKFLOW_MODULE_HAS_AMOUNT[v.appliesTo]) && (
                    <div className="grid gap-1 sm:col-span-2">
                      <Label htmlFor={`wf-min-${i}`}>Only from amount (optional)</Label>
                      <Input id={`wf-min-${i}`} type="number" min={0} value={s.minAmount} onChange={(e) => setStep(i, { minAmount: e.target.value })} placeholder="Applies to every request" />
                    </div>
                  )}
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={v.steps.length >= 10} onClick={() => setV({ ...v, steps: [...v.steps, { name: '', roleId: '', minAmount: '' }] })}>
              <Plus className="size-4" /> Add step
            </Button>
          </fieldset>
          {id && (
            <div className="flex items-center justify-between gap-4 rounded-md border p-3">
              <div>
                <Label htmlFor="wf-active">Accepting new requests</Label>
                <p className="text-xs text-muted-foreground">Turning this off keeps history and lets pending requests finish.</p>
              </div>
              <Switch id="wf-active" checked={v.isActive} onCheckedChange={(c) => setV({ ...v, isActive: c })} />
            </div>
          )}
          {detail.data && detail.data.versions.length > 1 && (
            <div className="text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Version history</p>
              <ul className="mt-1 space-y-0.5">
                {detail.data.versions.map((ver) => (
                  <li key={ver.version}>
                    Version {ver.version}: {ver.steps.map((s) => s.name).join(' → ')} · {ver.createdBy}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy || !v.name.trim() || v.steps.some((s) => !s.name.trim() || !s.roleId)}>
            {busy ? 'Saving…' : id ? 'Save workflow' : 'Create workflow'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function WorkflowsPage() {
  const { canAny } = useSession();
  const [dialog, setDialog] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const columns = useMemo<AppColumnDef<WorkflowRow>[]>(
    () => [
      {
        id: 'name',
        header: 'Workflow',
        meta: { sortField: 'name' },
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.name}</p>
            {row.original.description && <p className="text-xs text-muted-foreground">{row.original.description}</p>}
          </div>
        ),
      },
      {
        id: 'steps',
        header: 'Approval chain',
        cell: ({ row }) => (
          <ol className="flex flex-wrap items-center gap-1 text-sm">
            {row.original.steps.map((s, i) => (
              <li key={i} className="flex items-center gap-1">
                {i > 0 && <span className="text-muted-foreground">→</span>}
                <span>{s.roleName}</span>
                {s.minAmount != null && (
                  <span className="text-xs text-muted-foreground">
                    (from <Money value={s.minAmount} />)
                  </span>
                )}
              </li>
            ))}
          </ol>
        ),
      },
      {
        id: 'who',
        header: 'Who can submit',
        meta: { className: 'hidden lg:table-cell' },
        cell: ({ row }) =>
          row.original.appliesToLabel ? (
            <span>{row.original.appliesToLabel}</span>
          ) : row.original.requesterRoles.length ? (
            row.original.requesterRoles.map((r) => r.name).join(', ')
          ) : (
            <span className="text-muted-foreground">Any staff member</span>
          ),
      },
      { id: 'version', header: 'Version', meta: { className: 'hidden md:table-cell' }, cell: ({ row }) => <span className="tabular-nums">{row.original.version}</span> },
      { id: 'requests', header: 'Requests', meta: { className: 'hidden md:table-cell' }, cell: ({ row }) => <span className="tabular-nums">{row.original.requests}</span> },
      { id: 'status', header: 'Status', cell: ({ row }) => (row.original.isActive ? <Badge variant="success">Active</Badge> : <Badge variant="muted">Inactive</Badge>) },
    ],
    [],
  );
  return (
    <div>
      <PageHeader
        title="Workflows"
        description="Request types and their approval chains. Each step is approved by someone holding that role at the request’s campus."
        actions={
          canAny('workflows:create') && (
            <Button onClick={() => setDialog({ open: true, id: null })}>
              <Plus className="size-4" /> New workflow
            </Button>
          )
        }
      />
      <DataTable<WorkflowRow>
        endpoint="/workflows"
        queryKey={['workflows', 'list']}
        columns={columns}
        searchPlaceholder="Search workflows…"
        emptyTitle="No workflows yet"
        emptyDescription="Create a request type such as a purchase or event request, and choose who approves it."
        onRowClick={canAny('workflows:edit') ? (r) => setDialog({ open: true, id: r.id }) : undefined}
      />
      <WorkflowDialog id={dialog.id} open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} />
    </div>
  );
}
