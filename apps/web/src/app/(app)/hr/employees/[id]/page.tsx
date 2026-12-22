'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Banknote, CalendarCheck, Pencil, Plus, Trash2, UserCog } from 'lucide-react';
import { toast } from 'sonner';
import {
  EMPLOYEE_STATUSES,
  EMPLOYEE_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  GENDER_LABELS,
  LEFT_STATUSES,
  PAYMENT_METHOD_LABELS,
  STAFF_ATTENDANCE_STATUSES,
  STAFF_ATTENDANCE_STATUS_LABELS,
  type EmployeeStatus,
} from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { DocumentsTable } from '@/features/documents/documents-table';
import { monthOf, todayLocal, useMoney } from '@/features/fees/shared';
import { EmployeeDialog } from '@/features/hr/employee-dialog';
import { EmployeeStatusBadge, LeaveStatusBadge, personName } from '@/features/hr/shared';
import type { EmployeeDetail, LeaveBalances, LeaveRequest, PayComponent, SalaryRevision, StaffAttendanceReport } from '@/features/hr/types';

function StatusDialog({ employee, open, onOpenChange }: { employee: EmployeeDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<EmployeeStatus>(employee.status === 'ACTIVE' ? 'RESIGNED' : 'ACTIVE');
  const [leftOn, setLeftOn] = useState(todayLocal());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const leaving = LEFT_STATUSES.includes(status);
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/employees/${employee.id}/status`, { status, leftOn: leaving ? leftOn : null, reason: reason || null });
      toast.success(`Status changed to ${EMPLOYEE_STATUS_LABELS[status].toLowerCase()}`);
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not change the status.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Change employment status</DialogTitle>
          <DialogDescription>Employees with history are never deleted: record that they left instead.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="st-status">New status</Label>
            <NativeSelect id="st-status" value={status} onChange={(e) => setStatus(e.target.value as EmployeeStatus)}>
              {EMPLOYEE_STATUSES.filter((s) => s !== employee.status).map((s) => (
                <option key={s} value={s}>
                  {EMPLOYEE_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </div>
          {leaving && (
            <div className="grid gap-1.5">
              <Label htmlFor="st-left">Last working day</Label>
              <Input id="st-left" type="date" value={leftOn} onChange={(e) => setLeftOn(e.target.value)} />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="st-reason">Reason{leaving ? '' : ' (optional)'}</Label>
            <Textarea id="st-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={leaving && reason.trim().length < 5}>
            Change status
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SalaryDialog({ employee, open, onOpenChange }: { employee: EmployeeDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const components = useQuery({ queryKey: ['hr', 'pay-components', 'active'], queryFn: () => api.get<{ items: PayComponent[] }>('/pay-components', { isActive: true, pageSize: 100 }), enabled: open });
  const init = () => ({ effectiveFrom: `${monthOf()}-01`, basicSalary: '', paymentMethod: 'BANK_TRANSFER', bankName: '', accountTitle: personName(employee), accountNumber: '', note: '', items: [] as { componentId: string; amount: string }[] });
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
      await api.post(`/employees/${employee.id}/salaries`, {
        ...v,
        basicSalary: Number(v.basicSalary),
        items: v.items.filter((i) => i.componentId && i.amount).map((i) => ({ componentId: i.componentId, amount: Number(i.amount) })),
        bankName: v.bankName || null,
        accountTitle: v.accountTitle || null,
        accountNumber: v.accountNumber || null,
        note: v.note || null,
      });
      toast.success('Salary revision added');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the salary.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add a salary revision</DialogTitle>
          <DialogDescription>Salaries are never edited: a revision applies from its date, and payroll uses the one in force at month end.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="sal-from">Effective from</Label>
            <Input id="sal-from" type="date" value={v.effectiveFrom} onChange={(e) => setV({ ...v, effectiveFrom: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sal-basic">Basic salary</Label>
            <Input id="sal-basic" type="number" min="0" step="0.01" value={v.basicSalary} onChange={(e) => setV({ ...v, basicSalary: e.target.value })} />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label>Allowances and deductions</Label>
            {v.items.map((item, i) => (
              <div key={i} className="flex gap-2">
                <NativeSelect aria-label={`Component ${i + 1}`} value={item.componentId} onChange={(e) => setV({ ...v, items: v.items.map((x, j) => (j === i ? { ...x, componentId: e.target.value } : x)) })}>
                  <option value="">Choose…</option>
                  {(components.data?.items ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.type === 'EARNING' ? 'allowance' : 'deduction'})
                    </option>
                  ))}
                </NativeSelect>
                <Input aria-label={`Amount ${i + 1}`} type="number" min="0" step="0.01" className="w-36" value={item.amount} onChange={(e) => setV({ ...v, items: v.items.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)) })} />
                <Button variant="ghost" size="icon" aria-label={`Remove component ${i + 1}`} onClick={() => setV({ ...v, items: v.items.filter((_, j) => j !== i) })}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setV({ ...v, items: [...v.items, { componentId: '', amount: '' }] })}>
              <Plus /> Add component
            </Button>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sal-method">Paid by</Label>
            <NativeSelect id="sal-method" value={v.paymentMethod} onChange={(e) => setV({ ...v, paymentMethod: e.target.value })}>
              {(['BANK_TRANSFER', 'CASH', 'CHEQUE'] as const).map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sal-bank">Bank (optional)</Label>
            <Input id="sal-bank" value={v.bankName} onChange={(e) => setV({ ...v, bankName: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sal-title">Account title</Label>
            <Input id="sal-title" value={v.accountTitle} onChange={(e) => setV({ ...v, accountTitle: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sal-account">Account number{v.paymentMethod === 'BANK_TRANSFER' ? '' : ' (optional)'}</Label>
            <Input id="sal-account" value={v.accountNumber} onChange={(e) => setV({ ...v, accountNumber: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.basicSalary || !v.effectiveFrom}>
            Save salary
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SalaryTab({ employee }: { employee: EmployeeDetail }) {
  const queryClient = useQueryClient();
  const money = useMoney();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['hr', 'salaries', employee.id], queryFn: () => api.get<SalaryRevision[]>(`/employees/${employee.id}/salaries`) });
  const remove = async (s: SalaryRevision) => {
    try {
      await api.delete(`/employees/${employee.id}/salaries/${s.id}`);
      toast.success('Salary revision deleted');
      await queryClient.invalidateQueries({ queryKey: ['hr', 'salaries', employee.id] });
    } catch (e) {
      toast.error(errorText(e, 'Could not delete the revision.'));
    }
  };
  return (
    <div className="space-y-4">
      {employee.canEditPay && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen(true)}>
            <Banknote /> Add salary revision
          </Button>
        </div>
      )}
      {q.isLoading && <Skeleton className="h-40" />}
      {q.data?.length === 0 && <Alert variant="warning">No salary yet. This employee is left out of payroll until one is added.</Alert>}
      {q.data?.map((s) => (
        <Card key={s.id}>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">From {formatDate(s.effectiveFrom)}</CardTitle>
            <div className="flex items-center gap-2">
              {s.isCurrent && <Badge variant="success">Current</Badge>}
              {employee.canEditPay && !s.used && (
                <Button size="sm" variant="ghost" onClick={() => void remove(s)}>
                  <Trash2 /> Delete
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
            <dl className="space-y-1">
              <div className="flex justify-between gap-4">
                <dt>Basic salary</dt>
                <dd className="tabular-nums">{money(s.basicSalary)}</dd>
              </div>
              {s.items.map((i) => (
                <div key={i.id} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">
                    {i.component.name}
                    {i.component.type === 'DEDUCTION' ? ' (deduction)' : ''}
                  </dt>
                  <dd className={`tabular-nums ${i.component.type === 'DEDUCTION' ? 'text-destructive' : ''}`}>
                    {i.component.type === 'DEDUCTION' ? '−' : ''}
                    {money(i.amount)}
                  </dd>
                </div>
              ))}
            </dl>
            <dl className="space-y-1 rounded-lg bg-muted/50 p-3">
              <div className="flex justify-between gap-4">
                <dt>Gross</dt>
                <dd className="tabular-nums font-medium">{money(s.gross)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Fixed deductions</dt>
                <dd className="tabular-nums">{money(s.fixedDeductions)}</dd>
              </div>
              <div className="flex justify-between gap-4 border-t pt-1">
                <dt className="font-medium">Net (full month)</dt>
                <dd className="tabular-nums font-semibold">{money(s.net)}</dd>
              </div>
              <p className="pt-1 text-xs text-muted-foreground">
                {PAYMENT_METHOD_LABELS[s.paymentMethod]}
                {s.bankName ? ` · ${s.bankName}` : ''}
                {s.accountNumber ? ` · ${s.accountNumber}` : ''}
              </p>
            </dl>
          </CardContent>
        </Card>
      ))}
      <SalaryDialog employee={employee} open={open} onOpenChange={setOpen} />
    </div>
  );
}

function LeaveTab({ employee }: { employee: EmployeeDetail }) {
  const balances = useQuery({ queryKey: ['hr', 'leave-balances', employee.id], queryFn: () => api.get<LeaveBalances>('/leave-requests/balances', { employeeId: employee.id }) });
  const requests = useQuery({ queryKey: ['hr', 'leave', 'employee', employee.id], queryFn: () => api.get<{ items: LeaveRequest[] }>('/leave-requests', { employeeId: employee.id, pageSize: 50 }) });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {balances.data?.items.map((b) => (
          <Card key={b.leaveType.id}>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">{b.leaveType.name}</p>
              <p className="text-2xl font-semibold tabular-nums">{b.remaining ?? '∞'}</p>
              <p className="text-xs text-muted-foreground">
                {b.allowed ? `of ${b.allowed} left · ` : 'no annual limit · '}
                {b.approved} taken{b.pending ? ` · ${b.pending} pending` : ''}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Leave requests</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {requests.data?.items.length === 0 && <p className="text-sm text-muted-foreground">No leave requests.</p>}
          {requests.data?.items.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
              <div>
                <p className="font-medium">
                  {r.leaveType.name} · {r.days} day{r.days === 1 ? '' : 's'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatDate(r.startDate)} – {formatDate(r.endDate)} · {r.reason}
                </p>
              </div>
              <LeaveStatusBadge status={r.status} />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function AttendanceTab({ employee }: { employee: EmployeeDetail }) {
  const [period, setPeriod] = useState(monthOf());
  const q = useQuery({
    queryKey: ['hr', 'attendance-report', employee.campusId, period],
    queryFn: () => api.get<StaffAttendanceReport>('/staff-attendance/report', { campusId: employee.campusId, period }),
  });
  const row = q.data?.items.find((r) => r.employee.id === employee.id);
  return (
    <div className="space-y-4">
      <Input aria-label="Month" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-44" />
      {q.isLoading && <Skeleton className="h-24" />}
      {q.data && !row && <p className="text-sm text-muted-foreground">Not on the roll that month.</p>}
      {row && (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-7">
          <Card>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">Working days</p>
              <p className="text-2xl font-semibold tabular-nums">{row.workingDays}</p>
            </CardContent>
          </Card>
          {STAFF_ATTENDANCE_STATUSES.map((s) => (
            <Card key={s}>
              <CardContent className="p-4">
                <p className="text-sm text-muted-foreground">{STAFF_ATTENDANCE_STATUS_LABELS[s]}</p>
                <p className="text-2xl font-semibold tabular-nums">{row[s]}</p>
              </CardContent>
            </Card>
          ))}
          <Card>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">Not marked</p>
              <p className="text-2xl font-semibold tabular-nums">{row.unmarked}</p>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export default function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { canAny } = useSession();
  const { id } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const q = useQuery({ queryKey: ['hr', 'employee', id], queryFn: () => api.get<EmployeeDetail>(`/employees/${id}`) });
  const e = q.data;
  if (q.isError) return <Alert variant="destructive">{errorText(q.error, 'Could not load the employee.')}</Alert>;
  if (!e) return <Skeleton className="h-96" />;
  const remove = async () => {
    try {
      await api.delete(`/employees/${e.id}`);
      toast.success('Employee deleted');
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      router.push('/hr/employees');
    } catch (err) {
      toast.error(errorText(err, 'Could not delete the employee.'));
    }
  };
  // The API shows staff documents to those who can edit employees.
  const seesDocuments = e.canEdit && canAny('documents:view');
  const info: [string, React.ReactNode][] = [
    ['Employee number', e.employeeNumber],
    ['Campus', e.campus.name],
    ['Designation', e.designation?.name ?? '—'],
    ['Department', e.department?.name ?? '—'],
    ['Employment type', EMPLOYMENT_TYPE_LABELS[e.employmentType]],
    ['Joined', formatDate(e.joinDate)],
    ...(e.leftOn ? ([['Left', `${formatDate(e.leftOn)} · ${e.leftReason ?? ''}`]] as [string, string][]) : []),
    ['Gender', GENDER_LABELS[e.gender]],
    ['Date of birth', e.dateOfBirth ? formatDate(e.dateOfBirth) : '—'],
    ['Qualification', e.qualification ?? '—'],
    ['Email', e.email ?? '—'],
    ['Phone', e.phone ?? '—'],
    ['National ID', e.nationalId ?? '—'],
    ['Address', e.address ?? '—'],
    ['Emergency contact', e.emergencyContactName ? `${e.emergencyContactName}${e.emergencyContactPhone ? ` · ${e.emergencyContactPhone}` : ''}` : '—'],
    ['Sign-in account', e.user ? `${personName(e.user)} · ${e.user.email}` : 'Not linked'],
  ];
  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link href="/hr/employees">
          <ArrowLeft /> Employees
        </Link>
      </Button>
      <PageHeader
        title={personName(e)}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {e.employeeNumber} · {e.designation?.name ?? 'No designation'} <EmployeeStatusBadge status={e.status} />
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {e.canEdit && (
              <>
                <Button variant="outline" onClick={() => setEditing(true)}>
                  <Pencil /> Edit
                </Button>
                <Button variant="outline" onClick={() => setStatusOpen(true)}>
                  <UserCog /> Change status
                </Button>
              </>
            )}
            {e.canDelete && (
              <Button variant="ghost" onClick={() => void remove()}>
                <Trash2 /> Delete
              </Button>
            )}
          </div>
        }
      />
      <Tabs defaultValue="profile">
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          {e.canViewPay && <TabsTrigger value="salary">Salary</TabsTrigger>}
          {e.canViewLeave && <TabsTrigger value="leave">Leave</TabsTrigger>}
          {e.canViewAttendance && (
            <TabsTrigger value="attendance">
              <CalendarCheck className="size-4" /> Attendance
            </TabsTrigger>
          )}
          {seesDocuments && <TabsTrigger value="documents">Documents</TabsTrigger>}
        </TabsList>
        <TabsContent value="profile">
          <Card>
            <CardContent className="grid gap-x-8 gap-y-3 p-6 sm:grid-cols-2">
              {info.map(([k, val]) => (
                <div key={k}>
                  <p className="text-xs text-muted-foreground">{k}</p>
                  <p className="text-sm">{val}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
        {e.canViewPay && (
          <TabsContent value="salary">
            <SalaryTab employee={e} />
          </TabsContent>
        )}
        {e.canViewLeave && (
          <TabsContent value="leave">
            <LeaveTab employee={e} />
          </TabsContent>
        )}
        {e.canViewAttendance && (
          <TabsContent value="attendance">
            <AttendanceTab employee={e} />
          </TabsContent>
        )}
        {seesDocuments && (
          <TabsContent value="documents">
            <DocumentsTable employeeId={e.id} />
          </TabsContent>
        )}
      </Tabs>
      <EmployeeDialog open={editing} onOpenChange={setEditing} employee={e} />
      <StatusDialog key={`${e.status}-${String(statusOpen)}`} employee={e} open={statusOpen} onOpenChange={setStatusOpen} />
    </>
  );
}

