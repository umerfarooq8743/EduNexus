'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarX, Plus } from 'lucide-react';
import { TRANSPORT_DIRECTION_LABELS, TRANSPORT_DIRECTIONS, type TransportDirection } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge, Card, CardContent, Skeleton } from '@school/ui/display';
import { Input, NativeSelect, Switch } from '@school/ui/form-controls';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { Money, todayLocal, useMoney } from '@/features/fees/shared';
import { Field, FormDialog, PersonPicker, numOrNull, useDialogState, useSave, type PickedPerson } from '@/features/operations/kit';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { Allocation, Route, TransportSettings } from './types';

const useRoutes = (enabled = true) => useQuery({ queryKey: ['transport', 'route-options'], queryFn: () => api.get<{ items: Route[] }>('/transport/routes', { pageSize: 100 }), enabled });

function SeatDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const money = useMoney();
  const routes = useRoutes(open);
  const [v, set] = useDialogState<{ person: PickedPerson | null; routeId: string; stopId: string; direction: TransportDirection; startDate: string; fare: string }>(open, () => ({
    person: null,
    routeId: '',
    stopId: '',
    direction: 'BOTH',
    startDate: todayLocal(),
    fare: '',
  }));
  const { busy, save } = useSave('transport');
  const route = routes.data?.items.find((r) => r.id === v.routeId);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Give a student a seat"
      description="If the student already has a seat, it ends the day before this one starts."
      submitLabel="Save seat"
      busy={busy}
      disabled={!v.person || !v.stopId || !v.startDate}
      onSubmit={() =>
        save(() => api.post('/transport/allocations', { studentId: v.person!.id, stopId: v.stopId, direction: v.direction, startDate: v.startDate, fare: numOrNull(v.fare) }), 'Seat saved', 'Could not save the seat.')
      }
    >
      <Field id="se-route" label="Route">
        <NativeSelect id="se-route" value={v.routeId} onChange={(e) => set({ routeId: e.target.value, stopId: '', fare: '', person: null })}>
          <option value="">Choose…</option>
          {(routes.data?.items ?? [])
            .filter((r) => r.isActive)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {r.vehicle ? ` (${Math.max(0, r.vehicle.capacity - r.seatsTaken)} free)` : ''}
              </option>
            ))}
        </NativeSelect>
      </Field>
      <Field id="se-stop" label="Stop">
        <NativeSelect id="se-stop" value={v.stopId} disabled={!route} onChange={(e) => set({ stopId: e.target.value, fare: String(route?.stops.find((s) => s.id === e.target.value)?.fare ?? '') })}>
          <option value="">Choose…</option>
          {route?.stops.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {money(s.fare)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="se-student" label="Student" wide>
        <PersonPicker id="se-student" kind="student" campusId={route?.campusId} value={v.person} onChange={(person) => set({ person })} />
      </Field>
      <Field id="se-direction" label="Travels">
        <NativeSelect id="se-direction" value={v.direction} onChange={(e) => set({ direction: TRANSPORT_DIRECTIONS.find((d) => d === e.target.value) ?? 'BOTH' })}>
          {TRANSPORT_DIRECTIONS.map((d) => (
            <option key={d} value={d}>
              {TRANSPORT_DIRECTION_LABELS[d]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="se-start" label="First day">
        <Input id="se-start" type="date" value={v.startDate} onChange={(e) => set({ startDate: e.target.value })} />
      </Field>
      <Field id="se-fare" label="Monthly fare">
        <Input id="se-fare" type="number" min="0" step="0.01" value={v.fare} onChange={(e) => set({ fare: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

function EndDialog({ seat, onClose }: { seat: Allocation | null; onClose: () => void }) {
  const [v, set] = useDialogState(seat, () => ({ endDate: todayLocal() }));
  const { busy, save } = useSave('transport');
  return (
    <FormDialog
      open={seat !== null}
      onOpenChange={(o) => !o && onClose()}
      title="End this seat?"
      description={seat ? `${seat.student.firstName} ${seat.student.lastName} · ${seat.stop.route.name}, ${seat.stop.name}` : ''}
      submitLabel="End seat"
      busy={busy}
      disabled={!v.endDate}
      onSubmit={() => save(() => api.post(`/transport/allocations/${seat!.id}/end`, v), 'Seat ended', 'Could not end the seat.')}
    >
      <Field id="en-date" label="Last day">
        <Input id="en-date" type="date" value={v.endDate} onChange={(e) => set({ endDate: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

export function SeatsTab() {
  const { canAny } = useSession();
  const routes = useRoutes();
  const [routeId, setRouteId] = useState('');
  const [current, setCurrent] = useState(true);
  const [open, setOpen] = useState(false);
  const [ending, setEnding] = useState<Allocation | null>(null);
  const canEdit = canAny('transport:edit');
  const columns = useMemo<AppColumnDef<Allocation>[]>(
    () => [
      {
        id: 'student',
        header: 'Student',
        cell: (c) => (
          <div>
            <p className="font-medium">
              {c.row.original.student.firstName} {c.row.original.student.lastName}
            </p>
            <p className="text-xs text-muted-foreground">{c.row.original.student.admissionNumber}</p>
          </div>
        ),
      },
      {
        id: 'stop',
        header: 'Stop',
        cell: (c) => (
          <div>
            <p>{c.row.original.stop.name}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.stop.route.name}
              {c.row.original.direction === 'BOTH' ? '' : ` · ${TRANSPORT_DIRECTION_LABELS[c.row.original.direction].toLowerCase()}`}
            </p>
          </div>
        ),
      },
      { id: 'fare', header: 'Monthly fare', meta: { className: 'hidden text-right sm:table-cell', sortField: 'fare' }, cell: (c) => <Money value={c.row.original.fare} /> },
      {
        id: 'dates',
        header: 'Dates',
        meta: { className: 'hidden md:table-cell', sortField: 'startDate' },
        cell: (c) => {
          const a = c.row.original;
          const today = todayLocal();
          return (
            <div className="space-y-1">
              <p>
                {formatDate(a.startDate)} – {a.endDate ? formatDate(a.endDate) : 'now on'}
              </p>
              {a.startDate > today ? <Badge variant="info">Not started</Badge> : a.endDate && a.endDate < today ? <Badge variant="muted">Ended</Badge> : null}
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canEdit &&
          (!c.row.original.endDate || c.row.original.endDate >= todayLocal()) && (
            <div className="flex justify-end">
              <Button size="sm" variant="ghost" onClick={() => setEnding(c.row.original)}>
                <CalendarX /> End
              </Button>
            </div>
          ),
      },
    ],
    [canEdit],
  );
  return (
    <div className="space-y-3">
      {canAny('transport:create') && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen(true)}>
            <Plus /> Give a seat
          </Button>
        </div>
      )}
      <DataTable
        endpoint="/transport/allocations"
        queryKey={['transport', 'allocations']}
        columns={columns}
        params={{ routeId: routeId || undefined, current: current ? 'true' : undefined }}
        searchPlaceholder="Student or stop…"
        emptyTitle="No seats"
        emptyDescription="Students with a seat appear here."
        toolbar={
          <>
            <NativeSelect aria-label="Route filter" value={routeId} onChange={(e) => setRouteId(e.target.value)} className="w-44">
              <option value="">All routes</option>
              {(routes.data?.items ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </NativeSelect>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={current} onCheckedChange={setCurrent} aria-label="Hide ended seats" /> Hide ended
            </label>
          </>
        }
      />
      <SeatDialog open={open} onOpenChange={setOpen} />
      <EndDialog seat={ending} onClose={() => setEnding(null)} />
    </div>
  );
}

export function BillingTab() {
  const { canAny } = useSession();
  const canEdit = canAny('transport:edit');
  const q = useQuery({ queryKey: ['transport', 'settings'], queryFn: () => api.get<TransportSettings>('/transport/settings') });
  const [edit, setEdit] = useState<string | null>(null);
  const { busy, save } = useSave('transport');
  if (!q.data) return <Skeleton className="h-40" />;
  return (
    <Card className="max-w-xl">
      <CardContent className="space-y-4 p-6">
        <p className="text-sm text-muted-foreground">
          Choose the fee head for bus fares. Each student with a seat during a month then pays their monthly fare on that month’s fee voucher, in place of any class-wide amount under the same head. Vouchers already issued don’t change.
        </p>
        <Field id="bl-head" label="Bill fares under">
          <NativeSelect id="bl-head" disabled={!canEdit} value={edit ?? q.data.feeHeadId ?? ''} onChange={(e) => setEdit(e.target.value)}>
            <option value="">Don’t bill fares</option>
            {q.data.feeHeads.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {canEdit && (
          <Button loading={busy} disabled={edit === null} onClick={() => void save(() => api.put('/transport/settings', { feeHeadId: edit === '' ? null : edit }), 'Billing saved').then((ok) => ok && setEdit(null))}>
            Save
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
