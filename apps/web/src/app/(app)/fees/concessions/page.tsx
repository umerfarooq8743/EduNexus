'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgePercent, Check, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { CONCESSION_STATUSES, CONCESSION_STATUS_LABELS, CONCESSION_TYPES, CONCESSION_TYPE_LABELS, type ConcessionType } from '@school/shared';
import { Button } from '@school/ui/button';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { ConcessionStatusBadge, studentName, useFeeOptions, useMoney } from '@/features/fees/shared';
import type { Concession, StudentBrief } from '@/features/fees/types';
import { WorkflowNotice } from '@/features/workflows/shared';

function StudentPicker({ value, onChange }: { value: StudentBrief | null; onChange: (s: StudentBrief | null) => void }) {
  const [search, setSearch] = useState('');
  const term = useDebounced(search, 300);
  const results = useQuery({
    queryKey: ['students', 'picker', term],
    queryFn: () => api.get<{ items: StudentBrief[] }>('/students', { search: term, pageSize: 8 }),
    enabled: term.trim().length >= 2 && !value,
  });
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
        <span>
          <span className="font-medium">{studentName(value)}</span> <span className="text-muted-foreground">· {value.admissionNumber}</span>
        </span>
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          Change
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <Input id="cn-student" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type a name or admission number" autoComplete="off" />
      {(results.data?.items ?? []).length > 0 && (
        <ul className="max-h-48 overflow-y-auto rounded-md border text-sm" role="listbox" aria-label="Matching students">
          {results.data!.items.map((s) => (
            <li key={s.id}>
              <button type="button" role="option" aria-selected={false} className="w-full px-3 py-2 text-left hover:bg-accent" onClick={() => onChange(s)}>
                {studentName(s)} <span className="text-muted-foreground">· {s.admissionNumber}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const options = useFeeOptions(open);
  const currentYear = options.data?.academicYears.find((y) => y.isCurrent)?.id ?? options.data?.academicYears[0]?.id ?? '';
  const [student, setStudent] = useState<StudentBrief | null>(null);
  const [v, setV] = useState({ academicYearId: '', feeHeadId: '', type: 'PERCENTAGE' as ConcessionType, value: '', reason: '' });
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) {
      setStudent(null);
      setV({ academicYearId: '', feeHeadId: '', type: 'PERCENTAGE', value: '', reason: '' });
    }
  }
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/fee-concessions', { ...v, academicYearId: v.academicYearId || currentYear, feeHeadId: v.feeHeadId || null, studentId: student!.id });
      toast.success('Concession requested', { description: 'It applies to vouchers generated after it is approved.' });
      await queryClient.invalidateQueries({ queryKey: ['fees'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the request.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Request a concession</DialogTitle>
          <DialogDescription>Discounts and scholarships need approval by someone other than the requester.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="cn-student">Student</Label>
            <StudentPicker value={student} onChange={setStudent} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cn-year">Academic year</Label>
            <NativeSelect id="cn-year" value={v.academicYearId || currentYear} onChange={(e) => setV({ ...v, academicYearId: e.target.value })}>
              {(options.data?.academicYears ?? []).map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                  {y.isCurrent ? ' (current)' : ''}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cn-head">Applies to</Label>
            <NativeSelect id="cn-head" value={v.feeHeadId} onChange={(e) => setV({ ...v, feeHeadId: e.target.value })}>
              <option value="">All fees</option>
              {(options.data?.feeHeads ?? []).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cn-type">Type</Label>
            <NativeSelect id="cn-type" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as ConcessionType })}>
              {CONCESSION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {CONCESSION_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cn-value">{v.type === 'PERCENTAGE' ? 'Percentage' : 'Amount per voucher'}</Label>
            <Input id="cn-value" inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="cn-reason">Reason</Label>
            <Textarea id="cn-reason" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder="e.g. Sibling discount, merit scholarship" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!student || !Number(v.value) || v.reason.trim().length < 5}>
            Submit request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DecisionDialog({ concession, decision, onClose }: { concession: Concession | null; decision: 'APPROVED' | 'REJECTED' | 'REVOKED'; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const verb = decision === 'APPROVED' ? 'Approve' : decision === 'REJECTED' ? 'Reject' : 'Revoke';
  return (
    <Dialog open={concession !== null} onOpenChange={(o) => !o && !busy && (onClose(), setNote(''))}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{verb} this concession?</DialogTitle>
          <DialogDescription>
            {concession ? `${studentName(concession.student)} · ${concession.reason}` : ''}
            {decision === 'REVOKED' ? ' — vouchers already issued keep their concession; future vouchers will not.' : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="dc-note">{decision === 'APPROVED' ? 'Note (optional)' : 'Reason'}</Label>
          <Textarea id="dc-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => (onClose(), setNote(''))} disabled={busy}>
            Back
          </Button>
          <Button
            variant={decision === 'APPROVED' ? 'default' : 'destructive'}
            loading={busy}
            disabled={decision !== 'APPROVED' && note.trim().length < 5}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post(`/fee-concessions/${concession!.id}/decision`, { decision, note: note.trim() || null });
                toast.success(`Concession ${decision === 'APPROVED' ? 'approved' : decision === 'REJECTED' ? 'rejected' : 'revoked'}`);
                await queryClient.invalidateQueries({ queryKey: ['fees'] });
                onClose();
                setNote('');
              } catch (e) {
                toast.error(errorText(e, 'Could not save the decision.'));
              } finally {
                setBusy(false);
              }
            }}
          >
            {verb}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ConcessionsPage() {
  const { canAny } = useSession();
  const money = useMoney();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [deciding, setDeciding] = useState<{ c: Concession; d: 'APPROVED' | 'REJECTED' | 'REVOKED' } | null>(null);
  const columns = useMemo<AppColumnDef<Concession>[]>(
    () => [
      {
        id: 'student',
        header: 'Student',
        cell: (c) => (
          <div>
            <p className="font-medium">{studentName(c.row.original.student)}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.student.admissionNumber} · {c.row.original.academicYear.name}
            </p>
          </div>
        ),
      },
      {
        id: 'value',
        header: 'Concession',
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.type === 'PERCENTAGE' ? `${c.row.original.value}%` : money(c.row.original.value)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.feeHead?.name ?? 'All fees'}</p>
          </div>
        ),
      },
      { id: 'reason', header: 'Reason', meta: { className: 'hidden md:table-cell max-w-xs' }, cell: (c) => <span className="line-clamp-2 text-sm">{c.row.original.reason}</span> },
      {
        id: 'requested',
        header: 'Requested',
        meta: { sortField: 'createdAt', className: 'hidden lg:table-cell' },
        cell: (c) => (
          <span className="text-sm">
            {c.row.original.requestedBy.firstName} {c.row.original.requestedBy.lastName} · {formatDate(c.row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: (c) => (
          <div className="space-y-0.5">
            <ConcessionStatusBadge status={c.row.original.status} />
            {c.row.original.decidedBy && (
              <p className="text-xs text-muted-foreground">
                {c.row.original.decidedBy.firstName} {c.row.original.decidedBy.lastName}
                {c.row.original.decisionNote ? `: ${c.row.original.decisionNote}` : ''}
              </p>
            )}
            <WorkflowNotice workflow={c.row.original.workflow} />
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => (
          <div className="flex justify-end gap-1">
            {c.row.original.canApprove && (
              <Button size="sm" variant="outline" onClick={() => setDeciding({ c: c.row.original, d: 'APPROVED' })}>
                <Check /> Approve
              </Button>
            )}
            {c.row.original.canReject && (
              <Button size="sm" variant="ghost" onClick={() => setDeciding({ c: c.row.original, d: 'REJECTED' })}>
                <X /> Reject
              </Button>
            )}
            {c.row.original.canRevoke && (
              <Button size="sm" variant="ghost" onClick={() => setDeciding({ c: c.row.original, d: 'REVOKED' })}>
                <Undo2 /> Revoke
              </Button>
            )}
          </div>
        ),
      },
    ],
    [money],
  );
  return (
    <>
      <PageHeader
        title="Concessions"
        description="Discounts and scholarships. Approved concessions are applied when vouchers are generated."
        actions={
          canAny('fee_concessions:create') && (
            <Button onClick={() => setOpen(true)}>
              <BadgePercent /> Request concession
            </Button>
          )
        }
      />
      <DataTable
        endpoint="/fee-concessions"
        queryKey={['fees', 'concessions']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Student or reason…"
        emptyTitle="No concessions"
        emptyDescription="Requests for discounts and scholarships appear here."
        toolbar={
          <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-48">
            <option value="">All statuses</option>
            {CONCESSION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {CONCESSION_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <RequestDialog open={open} onOpenChange={setOpen} />
      <DecisionDialog concession={deciding?.c ?? null} decision={deciding?.d ?? 'APPROVED'} onClose={() => setDeciding(null)} />
    </>
  );
}
