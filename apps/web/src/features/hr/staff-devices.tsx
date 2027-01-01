'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Copy, FileUp, Plus, Save } from 'lucide-react';
import { toast } from 'sonner';
import { MAX_PUNCH_IMPORT_ROWS, PUNCH_SOURCE_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@school/ui/display';
import { Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith, useCanAt } from '@/features/admissions/dialogs';
import { api, errorText } from '@/lib/api';
import { applyMapping, guessMapping, parseCsv } from '@/lib/csv';
import { formatDate, formatDateTime } from '@/lib/format';
import { personName } from './shared';
import type { AttendanceDevice, AttendancePunch, PunchImportResult, StaffClockSettings } from './types';

function ClockCard({ campusId }: { campusId: string }) {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['hr', 'clock-settings', campusId], queryFn: () => api.get<StaffClockSettings>('/staff-attendance/clock-settings', { campusId }) });
  const [v, setV] = useState({ startTime: '08:00', graceMinutes: '10' });
  const [loadedFor, setLoadedFor] = useState('');
  const [busy, setBusy] = useState(false);
  const stamp = q.data ? `${q.data.campusId}|${q.dataUpdatedAt}` : '';
  if (q.data && stamp !== loadedFor) {
    setLoadedFor(stamp);
    setV({ startTime: q.data.startTime ?? '08:00', graceMinutes: String(q.data.graceMinutes ?? 10) });
  }
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/staff-attendance/clock-settings', { campusId, startTime: v.startTime, graceMinutes: Number(v.graceMinutes) });
      toast.success('Start time saved');
      await queryClient.invalidateQueries({ queryKey: ['hr', 'clock-settings'] });
    } catch (e) {
      toast.error(errorText(e, 'Could not save the start time.'));
    } finally {
      setBusy(false);
    }
  };
  if (!q.data) return <Skeleton className="h-32" />;
  const s = q.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">When staff are due</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          The first punch of a working day is the check-in: on time up to the start time plus the grace minutes, late after that. The last punch is the check-out. Marks made by hand are never changed by punches, and
          days of approved full-day leave are left alone.
        </p>
        {!s.configured && <Alert variant="warning">Set the start time before registering devices or importing punches.</Alert>}
        {s.canConfigure ? (
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="clk-start">Start time</Label>
              <Input id="clk-start" type="time" value={v.startTime} onChange={(e) => setV({ ...v, startTime: e.target.value })} className="w-36" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="clk-grace">Grace (minutes)</Label>
              <Input id="clk-grace" type="number" min="0" max="240" value={v.graceMinutes} onChange={(e) => setV({ ...v, graceMinutes: e.target.value })} className="w-32" />
            </div>
            <Button onClick={() => void save()} loading={busy} disabled={!v.startTime}>
              <Save /> Save
            </Button>
          </div>
        ) : (
          s.configured && (
            <p className="text-sm">
              Due at {s.startTime}, with {s.graceMinutes} minutes’ grace.
            </p>
          )
        )}
      </CardContent>
    </Card>
  );
}

function RegisterDeviceDialog({ campusId, open, onOpenChange }: { campusId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const [v, setV] = useState({ name: '', location: '' });
  const [token, setToken] = useState<string | null>(null);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) {
      setV({ name: '', location: '' });
      setToken(null);
    }
  }
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ token: string }>('/staff-attendance/devices', { campusId, name: v.name, location: v.location || null });
      setToken(r.token);
      await queryClient.invalidateQueries({ queryKey: ['hr', 'devices'] });
    } catch (e) {
      toast.error(errorText(e, 'Could not register the device.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{token ? 'Device registered' : 'Register an attendance device'}</DialogTitle>
          <DialogDescription>
            {token
              ? 'Copy this token into the device (or the bridge that forwards its punches) now. It is shown only once; if it is lost, revoke the device and register it again.'
              : 'A biometric or card reader that sends punches to this system. Staff are matched by employee number, so enrol each person on the device under their employee number.'}
          </DialogDescription>
        </DialogHeader>
        {token ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Input readOnly aria-label="Device token" value={token} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
              <Button
                variant="outline"
                aria-label="Copy token"
                onClick={() =>
                  void navigator.clipboard.writeText(token).then(
                    () => toast.success('Token copied'),
                    () => toast.error('Copy failed; select the token and copy it.'),
                  )
                }
              >
                <Copy />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              The device sends <code>POST /api/v1/staff-attendance/devices/punches</code> with <code>Authorization: Bearer &lt;token&gt;</code> and a body like{' '}
              <code>{'{"punches":[{"employeeNumber":"EMP-0001","timestamp":"2026-12-14 08:02:10"}]}'}</code>. Times without an offset are the organization’s local time.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="dev-name">Name</Label>
              <Input id="dev-name" maxLength={80} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Main gate reader" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="dev-location">Location (optional)</Label>
              <Input id="dev-location" maxLength={120} value={v.location} onChange={(e) => setV({ ...v, location: e.target.value })} />
            </div>
          </div>
        )}
        <DialogFooter>
          {token ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={() => void save()} loading={busy} disabled={!v.name.trim()}>
                Register device
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DevicesCard({ campusId, canConfigure }: { campusId: string; canConfigure: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [revoking, setRevoking] = useState<AttendanceDevice | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['hr', 'devices', campusId], queryFn: () => api.get<{ items: AttendanceDevice[] }>('/staff-attendance/devices', { campusId, pageSize: 100 }) });
  const revoke = async () => {
    if (!revoking) return;
    setBusy(true);
    try {
      await api.post(`/staff-attendance/devices/${revoking.id}/revoke`);
      toast.success('Device revoked');
      await queryClient.invalidateQueries({ queryKey: ['hr', 'devices'] });
      setRevoking(null);
    } catch (e) {
      toast.error(errorText(e, 'Could not revoke the device.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">Devices</CardTitle>
        {canConfigure && (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            <Plus /> Register device
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        {q.isLoading && <Skeleton className="h-16" />}
        {q.data && !q.data.items.length && <p className="text-sm text-muted-foreground">No devices registered at this campus.</p>}
        {q.data?.items.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
            <div>
              <p className="font-medium">
                {d.name} {d.isActive ? <Badge variant="success">Active</Badge> : <Badge variant="muted">Revoked</Badge>}
              </p>
              <p className="text-xs text-muted-foreground">
                {d.location ? `${d.location} · ` : ''}
                {d.punches} punches · {d.lastSeenAt ? `last sent ${formatDateTime(d.lastSeenAt)}` : 'nothing sent yet'}
                {d.revokedAt && d.revokedBy ? ` · revoked by ${personName(d.revokedBy)} on ${formatDate(d.revokedAt)}` : ''}
              </p>
            </div>
            {d.canRevoke && (
              <Button size="sm" variant="ghost" onClick={() => setRevoking(d)}>
                <Ban /> Revoke
              </Button>
            )}
          </div>
        ))}
      </CardContent>
      <RegisterDeviceDialog campusId={campusId} open={open} onOpenChange={setOpen} />
      <Dialog open={revoking !== null} onOpenChange={(o) => !o && !busy && setRevoking(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Revoke {revoking?.name}?</DialogTitle>
            <DialogDescription>Its token stops working at once. Punches it already sent are kept. This can’t be undone; register the device again to reconnect it.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevoking(null)} disabled={busy}>
              Back
            </Button>
            <Button variant="destructive" loading={busy} onClick={() => void revoke()}>
              Revoke device
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const PUNCH_ALIASES = {
  employeeNumber: ['employee number', 'employee no', 'emp no', 'employee id', 'user id', 'userid', 'pin', 'ac no', 'badge'],
  timestamp: ['timestamp', 'date time', 'datetime', 'punch time', 'check time', 'time stamp'],
  date: ['date', 'punch date'],
  time: ['time', 'punch time only'],
} as const;

function ImportCard({ campusId }: { campusId: string }) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<{ name: string; rows: { employeeNumber: string | null; timestamp: string | null }[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<PunchImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const read = async (f: File | undefined) => {
    setResult(null);
    setProblem(null);
    setFile(null);
    if (!f) return;
    const [headers, ...data] = parseCsv(await f.text());
    if (!headers || !data.length) return setProblem('The file has no rows.');
    if (data.length > MAX_PUNCH_IMPORT_ROWS) return setProblem(`At most ${MAX_PUNCH_IMPORT_ROWS.toLocaleString()} rows can be imported at once; split the file.`);
    const map = guessMapping(headers, PUNCH_ALIASES);
    if (map.employeeNumber < 0) return setProblem('No employee number column found. Name it “Employee number”.');
    if (map.timestamp < 0 && (map.date < 0 || map.time < 0)) return setProblem('No timestamp column found. Use a “Timestamp” column, or separate “Date” and “Time” columns.');
    const rows = applyMapping(data, map).map((r) => ({ employeeNumber: r.employeeNumber, timestamp: r.timestamp ?? (r.date && r.time ? `${r.date} ${r.time}` : null) }));
    setFile({ name: f.name, rows });
  };
  const send = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.post<PunchImportResult>('/staff-attendance/punches/import', { campusId, fileName: file.name, rows: file.rows, dryRun });
      setResult(r);
      if (!dryRun && r.imported > 0) {
        toast.success(`Imported ${r.imported} punches`);
        await queryClient.invalidateQueries({ queryKey: ['hr'] });
      } else if (!dryRun && r.failedRows) toast.error('Nothing was imported: fix the rows listed and try again.');
    } catch (e) {
      toast.error(errorText(e, 'Could not check the file.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import punches from a device file</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          A CSV with an employee number and a timestamp (YYYY-MM-DD HH:mm[:ss]) on each row, up to {MAX_PUNCH_IMPORT_ROWS.toLocaleString()} rows. Every row is checked first; if any row is wrong nothing is saved.
          Punches already stored are skipped.
        </p>
        <Input aria-label="Punch file" type="file" accept=".csv,text/csv" onChange={(e) => void read(e.target.files?.[0])} />
        {problem && <Alert variant="destructive">{problem}</Alert>}
        {file && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm">
              {file.name}: {file.rows.length} rows
            </span>
            <Button variant="outline" onClick={() => void send(true)} loading={busy}>
              Check file
            </Button>
            <Button onClick={() => void send(false)} loading={busy} disabled={!result?.dryRun || result.failedRows > 0 || result.newPunches === 0}>
              <FileUp /> Import
            </Button>
          </div>
        )}
        {result && (
          <div className="space-y-2 text-sm">
            {result.dryRun ? (
              <p>
                {result.validRows} of {result.totalRows} rows are fine · {result.newPunches} new punches · {result.duplicates} already stored
              </p>
            ) : (
              result.days && (
                <p>
                  Imported {result.imported} punches ({result.duplicates} already stored). Attendance: {result.days.created} days added, {result.days.updated} updated, {result.days.kept} marked by hand kept,{' '}
                  {result.days.onLeave} on leave, {result.days.notWorkingDay} not working days, {result.days.locked} in finalized months, {result.days.notOnRoll} not on the roll.
                </p>
              )
            )}
            {result.errors.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-md border p-2">
                {result.errors.map((e, i) => (
                  <p key={i} className="text-xs">
                    Row {e.row}: {e.message}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PunchesTable({ campusId }: { campusId: string }) {
  const [date, setDate] = useState('');
  const columns = useMemo<AppColumnDef<AttendancePunch>[]>(
    () => [
      {
        id: 'employee',
        header: 'Employee',
        cell: (c) => (
          <div>
            <p className="font-medium">{personName(c.row.original.employee)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.employee.employeeNumber}</p>
          </div>
        ),
      },
      { id: 'when', header: 'Punch', meta: { sortField: 'punchedAt' }, cell: (c) => `${formatDate(c.row.original.localDate)} ${c.row.original.localTime}` },
      {
        id: 'source',
        header: 'From',
        cell: (c) => (
          <span className="text-sm">
            {PUNCH_SOURCE_LABELS[c.row.original.source]}
            {c.row.original.device ? ` · ${c.row.original.device.name}` : c.row.original.importedBy ? ` · ${personName(c.row.original.importedBy)}` : ''}
          </span>
        ),
      },
    ],
    [],
  );
  return (
    <DataTable
      endpoint="/staff-attendance/punches"
      queryKey={['hr', 'punches', campusId]}
      columns={columns}
      params={{ campusId, date: date || undefined }}
      searchPlaceholder="Employee…"
      emptyTitle="No punches"
      emptyDescription="Punches from devices and imported files appear here."
      toolbar={<Input aria-label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />}
    />
  );
}

/** Staff attendance from biometric or card-reader punches: start time, devices, file import and the raw punches. */
export function DevicesTab() {
  const { allowed, preferred } = useCampusesWith('staff_attendance:view');
  const canAt = useCanAt();
  const [campusId, setCampusId] = useState('');
  const campus = campusId || preferred;
  if (!campus) return <Alert variant="info">You have no campus to manage staff attendance for.</Alert>;
  return (
    <div className="space-y-4">
      {allowed.length > 1 && (
        <NativeSelect aria-label="Campus" value={campus} onChange={(e) => setCampusId(e.target.value)} className="w-48">
          {allowed.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <ClockCard key={`clock-${campus}`} campusId={campus} />
        <DevicesCard key={`devices-${campus}`} campusId={campus} canConfigure={canAt(campus, 'staff_attendance:configure')} />
      </div>
      {canAt(campus, 'staff_attendance:edit') && <ImportCard key={`import-${campus}`} campusId={campus} />}
      <PunchesTable campusId={campus} />
    </div>
  );
}
