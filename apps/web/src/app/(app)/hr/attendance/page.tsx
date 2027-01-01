'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { toast } from 'sonner';
import { STAFF_ATTENDANCE_SOURCE_LABELS, STAFF_ATTENDANCE_STATUSES, STAFF_ATTENDANCE_STATUS_LABELS, type StaffAttendanceStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Input, NativeSelect } from '@school/ui/form-controls';
import { api, errorText } from '@/lib/api';
import { PageHeader } from '@/components/page-header';
import { monthOf, todayLocal } from '@/features/fees/shared';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { OvertimeTab } from '@/features/hr/payroll-extras';
import { StaffAttendanceBadge, personName } from '@/features/hr/shared';
import { DevicesTab } from '@/features/hr/staff-devices';
import type { StaffAttendanceReport, StaffRegister } from '@/features/hr/types';

type Row = { status: StaffAttendanceStatus; checkIn: string; checkOut: string; note: string };

function CampusPicker({ campuses, value, onChange }: { campuses: { id: string; name: string }[]; value: string; onChange: (v: string) => void }) {
  if (campuses.length <= 1) return null;
  return (
    <NativeSelect aria-label="Campus" value={value} onChange={(e) => onChange(e.target.value)} className="w-48">
      {campuses.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </NativeSelect>
  );
}

function RegisterTab() {
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('staff_attendance:view');
  const [campusId, setCampusId] = useState(preferred);
  const [date, setDate] = useState(todayLocal());
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [loadedFor, setLoadedFor] = useState('');
  const [busy, setBusy] = useState(false);
  const campus = campusId || preferred;
  const q = useQuery({ queryKey: ['hr', 'register', campus, date], queryFn: () => api.get<StaffRegister>('/staff-attendance/register', { campusId: campus, date }), enabled: !!campus && !!date });
  const stamp = q.data ? `${q.data.campusId}|${q.data.date}|${q.dataUpdatedAt}` : '';
  if (q.data && stamp !== loadedFor) {
    setLoadedFor(stamp);
    setRows(
      Object.fromEntries(
        q.data.employees.map((r) => [
          r.employee.id,
          { status: r.record?.status ?? (r.leave ? (r.leave.isHalfDay ? 'HALF_DAY' : 'ON_LEAVE') : 'PRESENT'), checkIn: r.record?.checkIn ?? '', checkOut: r.record?.checkOut ?? '', note: r.record?.note ?? '' },
        ]),
      ),
    );
  }
  const reg = q.data;
  const marked = reg?.employees.filter((r) => r.record).length ?? 0;
  const save = async () => {
    if (!reg) return;
    setBusy(true);
    try {
      const res = await api.put<{ saved: number }>('/staff-attendance', {
        campusId: reg.campusId,
        date: reg.date,
        records: reg.employees.map((r) => {
          const v = rows[r.employee.id]!;
          return { employeeId: r.employee.id, status: v.status, checkIn: v.checkIn || null, checkOut: v.checkOut || null, note: v.note || null };
        }),
      });
      toast.success(`Attendance saved for ${res.saved} employees`);
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
    } catch (e) {
      toast.error(errorText(e, 'Could not save attendance.'));
    } finally {
      setBusy(false);
    }
  };
  const set = (id: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...r[id]!, ...patch } }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <CampusPicker campuses={allowed} value={campus} onChange={setCampusId} />
        <Input aria-label="Date" type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} className="w-44" />
        {reg?.canMark && (
          <>
            <Button
              variant="outline"
              onClick={() => setRows((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, reg.employees.find((e) => e.employee.id === k)?.leave ? v : { ...v, status: 'PRESENT' as const }])))}
            >
              Mark all present
            </Button>
            <Button onClick={() => void save()} loading={busy} disabled={!reg.employees.length}>
              <Save /> Save attendance
            </Button>
          </>
        )}
      </div>
      {q.isLoading && <Skeleton className="h-64" />}
      {reg && (
        <>
          {reg.isHoliday && <Alert variant="info">This day is a holiday.</Alert>}
          {!reg.isHoliday && !reg.isWorkingDay && <Alert variant="info">This is not a working day.</Alert>}
          {reg.isFuture && <Alert variant="info">Attendance can’t be marked in advance.</Alert>}
          {reg.locked && <Alert variant="warning">Payroll for this month is finalized, so its attendance is locked.</Alert>}
          {!reg.canMark && reg.isWorkingDay && !reg.isFuture && !reg.locked && <Alert variant="info">You can view this register but not change it.</Alert>}
          <p className="text-sm text-muted-foreground">
            {marked} of {reg.employees.length} marked
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Check-in</TableHead>
                  <TableHead className="hidden md:table-cell">Check-out</TableHead>
                  <TableHead className="hidden lg:table-cell">Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reg.employees.map((r) => {
                  const v = rows[r.employee.id];
                  if (!v) return null;
                  const name = personName(r.employee);
                  return (
                    <TableRow key={r.employee.id}>
                      <TableCell>
                        <p className="font-medium">{name}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.employee.employeeNumber} · {r.employee.designation?.name ?? '—'}
                          {r.leave ? ` · ${r.leave.isHalfDay ? 'half day of' : 'on'} ${r.leave.name.toLowerCase()}` : ''}
                        </p>
                        {r.record?.source === 'DEVICE' && (
                          <p className="text-xs text-muted-foreground">
                            {STAFF_ATTENDANCE_SOURCE_LABELS.DEVICE}
                            {r.record.device ? ` · ${r.record.device.name}` : ''}
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        {reg.canMark ? (
                          <NativeSelect aria-label={`Status for ${name}`} value={v.status} onChange={(e) => set(r.employee.id, { status: e.target.value as StaffAttendanceStatus })} className="w-36">
                            {STAFF_ATTENDANCE_STATUSES.filter((s) => s !== 'ON_LEAVE' || (r.leave && !r.leave.isHalfDay)).map((s) => (
                              <option key={s} value={s}>
                                {STAFF_ATTENDANCE_STATUS_LABELS[s]}
                              </option>
                            ))}
                          </NativeSelect>
                        ) : r.record ? (
                          <StaffAttendanceBadge status={r.record.status} />
                        ) : (
                          <span className="text-sm text-muted-foreground">Not marked</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        {reg.canMark ? (
                          <Input aria-label={`Check-in for ${name}`} type="time" value={v.checkIn} onChange={(e) => set(r.employee.id, { checkIn: e.target.value })} className="w-32" />
                        ) : (
                          (r.record?.checkIn ?? '—')
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        {reg.canMark ? (
                          <Input aria-label={`Check-out for ${name}`} type="time" value={v.checkOut} onChange={(e) => set(r.employee.id, { checkOut: e.target.value })} className="w-32" />
                        ) : (
                          (r.record?.checkOut ?? '—')
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {reg.canMark ? <Input aria-label={`Note for ${name}`} value={v.note} onChange={(e) => set(r.employee.id, { note: e.target.value })} /> : (r.record?.note ?? '')}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}

function ReportTab() {
  const { allowed, preferred } = useCampusesWith('staff_attendance:view');
  const [campusId, setCampusId] = useState(preferred);
  const [period, setPeriod] = useState(monthOf());
  const campus = campusId || preferred;
  const q = useQuery({ queryKey: ['hr', 'attendance-report', campus, period], queryFn: () => api.get<StaffAttendanceReport>('/staff-attendance/report', { campusId: campus, period }), enabled: !!campus });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <CampusPicker campuses={allowed} value={campus} onChange={setCampusId} />
        <Input aria-label="Month" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-44" />
      </div>
      {q.isLoading && <Skeleton className="h-64" />}
      {q.data && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Working days</TableHead>
                {STAFF_ATTENDANCE_STATUSES.map((s) => (
                  <TableHead key={s} className="text-right">
                    {STAFF_ATTENDANCE_STATUS_LABELS[s]}
                  </TableHead>
                ))}
                <TableHead className="text-right">Not marked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.items.map((r) => (
                <TableRow key={r.employee.id}>
                  <TableCell>
                    <p className="font-medium">{r.name}</p>
                    <p className="text-xs text-muted-foreground">{r.employee.employeeNumber}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.workingDays}</TableCell>
                  {STAFF_ATTENDANCE_STATUSES.map((s) => (
                    <TableCell key={s} className={`text-right tabular-nums ${s === 'ABSENT' && r[s] ? 'font-medium text-destructive' : ''}`}>
                      {r[s]}
                    </TableCell>
                  ))}
                  <TableCell className="text-right tabular-nums text-muted-foreground">{r.unmarked}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function StaffAttendancePage() {
  return (
    <>
      <PageHeader title="Staff attendance" description="Daily register for employees. Absences and half days reduce pay; approved leave is shown on the register." />
      <Tabs defaultValue="register">
        <TabsList>
          <TabsTrigger value="register">Daily register</TabsTrigger>
          <TabsTrigger value="report">Monthly report</TabsTrigger>
          <TabsTrigger value="overtime">Overtime</TabsTrigger>
          <TabsTrigger value="devices">Devices and punches</TabsTrigger>
        </TabsList>
        <TabsContent value="register">
          <RegisterTab />
        </TabsContent>
        <TabsContent value="report">
          <ReportTab />
        </TabsContent>
        <TabsContent value="overtime">
          <OvertimeTab />
        </TabsContent>
        <TabsContent value="devices">
          <DevicesTab />
        </TabsContent>
      </Tabs>
    </>
  );
}
