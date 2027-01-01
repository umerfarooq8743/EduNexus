'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { BellRing, FilePlus2, Printer } from 'lucide-react';
import { toast } from 'sonner';
import {
  FEE_REMINDER_COOLDOWN_DAYS,
  FEE_REMINDER_KINDS,
  FEE_REMINDER_KIND_LABELS,
  FEE_VOUCHER_STATUSES,
  FEE_VOUCHER_STATUS_LABELS,
  NOTIFICATION_CHANNEL_LABELS,
  periodLabel,
  type FeeReminderKind,
} from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { CampusField, Field, FormDialog, useDialogState } from '@/features/operations/kit';
import { Money, VoucherStatusBadge, monthOf, studentName, todayLocal, useFeeOptions, useMoney } from '@/features/fees/shared';
import type { GenerateResult, ReminderResult, VoucherRow } from '@/features/fees/types';
import { formatDate } from '@/lib/format';

function GenerateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const money = useMoney();
  const options = useFeeOptions(open);
  const { allowed, preferred } = useCampusesWith('fees:create');
  const initial = () => ({ campusId: preferred, classId: '', sectionId: '', period: monthOf(0), issueDate: todayLocal(), dueDate: '' });
  const [v, setV] = useState(initial);
  const [preview, setPreview] = useState<GenerateResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) {
      setV(initial());
      setPreview(null);
    }
  }
  const set = (patch: Partial<typeof v>) => {
    setV({ ...v, ...patch });
    setPreview(null);
  };
  const classes = (options.data?.classes ?? []).filter((c) => c.campusId === v.campusId);
  const sections = (options.data?.sections ?? []).filter((s) => s.classId === v.classId);
  const body = { ...v, classId: v.classId || null, sectionId: v.sectionId || null, dueDate: v.dueDate || null };
  const run = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const res = await api.post<GenerateResult>('/fee-vouchers/generate', { ...body, dryRun });
      if (dryRun) setPreview(res);
      else {
        toast.success(`${res.created} voucher(s) generated`, { description: `${res.periodLabel} · ${money(res.totals.net)} billed` });
        await queryClient.invalidateQueries({ queryKey: ['fees'] });
        onOpenChange(false);
      }
    } catch (e) {
      toast.error(errorText(e, 'Could not generate vouchers.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Generate fee vouchers</DialogTitle>
          <DialogDescription>One voucher per active student for the month, from their class fee structure and approved concessions. Students who already have a voucher for the month are skipped.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {allowed.length > 1 && (
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="gv-campus">Campus</Label>
              <NativeSelect id="gv-campus" value={v.campusId} onChange={(e) => set({ campusId: e.target.value, classId: '', sectionId: '' })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="gv-class">Class</Label>
            <NativeSelect id="gv-class" value={v.classId} onChange={(e) => set({ classId: e.target.value, sectionId: '' })}>
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="gv-section">Section</Label>
            <NativeSelect id="gv-section" value={v.sectionId} disabled={!v.classId} onChange={(e) => set({ sectionId: e.target.value })}>
              <option value="">All sections</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="gv-period">Month</Label>
            <Input id="gv-period" type="month" value={v.period} onChange={(e) => set({ period: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="gv-issue">Issue date</Label>
            <Input id="gv-issue" type="date" value={v.issueDate} onChange={(e) => set({ issueDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="gv-due">Due date</Label>
            <Input id="gv-due" type="date" value={v.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
            <p className="text-xs text-muted-foreground">Leave empty to use each fee structure&apos;s due day in that month.</p>
          </div>
        </div>
        {preview && (
          <Alert variant={preview.toCreate ? 'info' : 'warning'}>
            <p className="font-medium">
              {preview.periodLabel} · {preview.academicYear}: {preview.toCreate} of {preview.students} students will get a voucher.
            </p>
            <p className="text-sm">
              Billed {money(preview.totals.gross)} − concessions {money(preview.totals.concession)} = <strong>{money(preview.totals.net)}</strong>
            </p>
            {(preview.skipped.ALREADY_ISSUED > 0 || preview.skipped.NO_FEE_STRUCTURE > 0 || preview.skipped.NOTHING_TO_BILL > 0) && (
              <p className="text-sm">
                Skipped: {preview.skipped.ALREADY_ISSUED} already issued · {preview.skipped.NO_FEE_STRUCTURE} without a fee structure
                {preview.classesWithoutStructure.length ? ` (${preview.classesWithoutStructure.join(', ')})` : ''} · {preview.skipped.NOTHING_TO_BILL} with nothing to bill
              </p>
            )}
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {preview && preview.toCreate > 0 ? (
            <Button onClick={() => void run(false)} loading={busy}>
              Generate {preview.toCreate} voucher{preview.toCreate === 1 ? '' : 's'}
            </Button>
          ) : (
            <Button onClick={() => void run(true)} loading={busy} disabled={!v.campusId || !v.period || !v.issueDate}>
              Preview
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Choose which of a month's vouchers to print together. */
function PrintDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const options = useFeeOptions(open);
  const { allowed, preferred } = useCampusesWith('fees:view');
  const [v, set] = useDialogState(open, () => ({ campusId: preferred, classId: '', sectionId: '', period: monthOf(0), unpaid: false }));
  const classes = (options.data?.classes ?? []).filter((c) => c.campusId === v.campusId);
  const sections = (options.data?.sections ?? []).filter((s) => s.classId === v.classId);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Print vouchers"
      description="Opens every voucher of the month, one to a page. Cancelled vouchers are left out."
      submitLabel="Show vouchers"
      busy={false}
      disabled={!v.period}
      onSubmit={() => {
        const params = new URLSearchParams({ period: v.period });
        for (const key of ['campusId', 'classId', 'sectionId'] as const) if (v[key]) params.set(key, v[key]);
        if (v.unpaid) params.set('unpaid', 'true');
        router.push(`/fees/vouchers/print?${params}`);
        return Promise.resolve(true);
      }}
    >
      <CampusField campuses={allowed} value={v.campusId} onChange={(campusId) => set({ campusId, classId: '', sectionId: '' })} />
      <Field id="pv-period" label="Month">
        <Input id="pv-period" type="month" value={v.period} onChange={(e) => set({ period: e.target.value })} />
      </Field>
      <Field id="pv-class" label="Class">
        <NativeSelect id="pv-class" value={v.classId} onChange={(e) => set({ classId: e.target.value, sectionId: '' })}>
          <option value="">All classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="pv-section" label="Section">
        <NativeSelect id="pv-section" value={v.sectionId} disabled={!v.classId} onChange={(e) => set({ sectionId: e.target.value })}>
          <option value="">All sections</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="flex items-center gap-2 sm:col-span-2">
        <Checkbox id="pv-unpaid" checked={v.unpaid} onCheckedChange={(c) => set({ unpaid: c === true })} />
        <Label htmlFor="pv-unpaid">Only vouchers with a balance to pay</Label>
      </div>
    </FormDialog>
  );
}

/** Preview, then send, fee reminders to the guardians of students with unpaid vouchers. */
function RemindDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const money = useMoney();
  const { allowed, preferred } = useCampusesWith('fees:edit');
  const initial = () => ({ campusId: preferred, kind: 'OVERDUE' as FeeReminderKind, dueWithinDays: '3' });
  const [v, setV] = useState(initial);
  const [preview, setPreview] = useState<ReminderResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) {
      setV(initial());
      setPreview(null);
    }
  }
  const set = (patch: Partial<typeof v>) => {
    setV({ ...v, ...patch });
    setPreview(null);
  };
  const days = Number(v.dueWithinDays);
  const daysOk = v.kind === 'OVERDUE' || (Number.isInteger(days) && days >= 1 && days <= 30);
  const run = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const res = await api.post<ReminderResult>('/fee-vouchers/reminders', {
        campusId: v.campusId,
        kind: v.kind,
        dueWithinDays: v.kind === 'DUE_SOON' ? days : null,
        dryRun,
      });
      if (dryRun) setPreview(res);
      else {
        toast.success(`Reminders sent for ${res.sent} voucher${res.sent === 1 ? '' : 's'}`, { description: `${res.guardians} guardian(s) · ${money(res.balance)} outstanding` });
        onOpenChange(false);
      }
    } catch (e) {
      toast.error(errorText(e, 'Could not send reminders.'));
    } finally {
      setBusy(false);
    }
  };
  const channels = preview?.channels.map((c) => NOTIFICATION_CHANNEL_LABELS[c]).join(', ');
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send fee reminders</DialogTitle>
          <DialogDescription>
            Guardians who receive school messages are reminded of unpaid and part-paid vouchers. A voucher reminded in the last {FEE_REMINDER_COOLDOWN_DAYS} days is skipped.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {allowed.length > 1 && (
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="rm-campus">Campus</Label>
              <NativeSelect id="rm-campus" value={v.campusId} onChange={(e) => set({ campusId: e.target.value })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="rm-kind">Which vouchers</Label>
            <NativeSelect id="rm-kind" value={v.kind} onChange={(e) => set({ kind: e.target.value as FeeReminderKind })}>
              {FEE_REMINDER_KINDS.map((k) => (
                <option key={k} value={k}>
                  {FEE_REMINDER_KIND_LABELS[k]}
                </option>
              ))}
            </NativeSelect>
          </div>
          {v.kind === 'DUE_SOON' && (
            <div className="grid gap-1.5">
              <Label htmlFor="rm-days">Due within (days)</Label>
              <Input id="rm-days" type="number" min={1} max={30} value={v.dueWithinDays} onChange={(e) => set({ dueWithinDays: e.target.value })} />
            </div>
          )}
        </div>
        {preview && (
          <Alert variant={preview.toSend ? 'info' : 'warning'}>
            <p className="font-medium">
              {preview.toSend
                ? `${preview.toSend} of ${preview.vouchers} voucher${preview.vouchers === 1 ? '' : 's'} will be reminded: ${preview.guardians} guardian(s) of ${preview.students} student(s).`
                : `No reminders to send (${preview.vouchers} matching voucher${preview.vouchers === 1 ? '' : 's'}).`}
            </p>
            <p className="text-sm">
              Due {preview.dueFrom ? `${formatDate(preview.dueFrom)} – ` : 'on or before '}
              {formatDate(preview.dueTo)} · {money(preview.balance)} outstanding{channels ? ` · sent by ${channels}` : ''}
            </p>
            {(preview.recentlyReminded > 0 || preview.withoutContact > 0) && (
              <p className="text-sm">
                Skipped: {preview.recentlyReminded} reminded recently · {preview.withoutContact} without a guardian we can reach
              </p>
            )}
            {preview.channels.length === 0 && <p className="text-sm">Fee reminders are switched off for every channel. Turn them on in notification settings.</p>}
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          {preview && preview.toSend > 0 ? (
            <Button onClick={() => void run(false)} loading={busy}>
              Send {preview.toSend} reminder{preview.toSend === 1 ? '' : 's'}
            </Button>
          ) : (
            <Button onClick={() => void run(true)} loading={busy} disabled={!v.campusId || !daysOk}>
              Preview
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function VouchersPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const [status, setStatus] = useState('');
  const [period, setPeriod] = useState('');
  const [open, setOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [reminding, setReminding] = useState(false);
  const columns = useMemo<AppColumnDef<VoucherRow>[]>(
    () => [
      { id: 'number', header: 'Voucher', meta: { sortField: 'number' }, cell: (c) => <span className="font-mono text-xs">{c.row.original.number}</span> },
      {
        id: 'student',
        header: 'Student',
        cell: (c) => (
          <div>
            <p className="font-medium">{studentName(c.row.original.student)}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.student.admissionNumber} · {c.row.original.schoolClass.name} – {c.row.original.section.name}
            </p>
          </div>
        ),
      },
      { id: 'period', header: 'Month', meta: { sortField: 'period' }, cell: (c) => periodLabel(c.row.original.period) },
      { id: 'dueDate', header: 'Due', meta: { sortField: 'dueDate', className: 'hidden md:table-cell' }, cell: (c) => formatDate(c.row.original.dueDate) },
      { id: 'netAmount', header: 'Amount', meta: { sortField: 'netAmount' }, cell: (c) => <Money value={c.row.original.netAmount + c.row.original.fineAmount} /> },
      { id: 'balance', header: 'Balance', cell: (c) => <Money value={c.row.original.balance} className={c.row.original.balance > 0 ? 'font-medium' : 'text-muted-foreground'} /> },
      { id: 'status', header: 'Status', cell: (c) => <VoucherStatusBadge status={c.row.original.status} overdue={c.row.original.overdue} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader
        title="Fee vouchers"
        description="Monthly vouchers per student. Payments are recorded against a voucher; nothing posted is ever deleted."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setPrinting(true)}>
              <Printer /> Print vouchers
            </Button>
            {canAny('fees:edit') && (
              <Button variant="outline" onClick={() => setReminding(true)}>
                <BellRing /> Send reminders
              </Button>
            )}
            {canAny('fees:create') && (
              <Button onClick={() => setOpen(true)}>
                <FilePlus2 /> Generate vouchers
              </Button>
            )}
          </div>
        }
      />
      <DataTable
        endpoint="/fee-vouchers"
        queryKey={['fees', 'vouchers']}
        columns={columns}
        params={{ status: status === 'OVERDUE' ? undefined : status || undefined, overdue: status === 'OVERDUE' ? 'true' : undefined, period: period || undefined }}
        searchPlaceholder="Voucher number, student name or admission number…"
        onRowClick={(r) => router.push(`/fees/vouchers/${r.id}`)}
        emptyTitle="No vouchers yet"
        emptyDescription="Set up fee structures, then generate vouchers for a month."
        toolbar={
          <>
            <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
              <option value="">All statuses</option>
              <option value="OVERDUE">Overdue</option>
              {FEE_VOUCHER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {FEE_VOUCHER_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            <Input aria-label="Month" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-40" />
          </>
        }
      />
      <GenerateDialog open={open} onOpenChange={setOpen} />
      <PrintDialog open={printing} onOpenChange={setPrinting} />
      <RemindDialog open={reminding} onOpenChange={setReminding} />
    </>
  );
}
