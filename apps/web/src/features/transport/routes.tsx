'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Input, Label, NativeSelect, Switch } from '@school/ui/form-controls';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { todayLocal } from '@/features/fees/shared';
import { CampusField, Field, FormDialog, orNull, useDialogState, useSave } from '@/features/operations/kit';
import { api, downloadFile, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { LastPosition, TrackersDialog } from './tracking';
import type { Route, Vehicle } from './types';

// ── Vehicles ─────────────────────────────────────────────────────────────────

function VehicleDialog({ vehicle, open, onOpenChange }: { vehicle: Vehicle | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { allowed, preferred } = useCampusesWith('transport:create');
  const [v, set] = useDialogState(open, () => ({
    campusId: preferred,
    registrationNumber: vehicle?.registrationNumber ?? '',
    description: vehicle?.description ?? '',
    capacity: vehicle ? String(vehicle.capacity) : '',
    driverName: vehicle?.driverName ?? '',
    driverPhone: vehicle?.driverPhone ?? '',
    driverLicense: vehicle?.driverLicense ?? '',
    insuranceExpiry: vehicle?.insuranceExpiry ?? '',
    fitnessExpiry: vehicle?.fitnessExpiry ?? '',
    isActive: vehicle?.isActive ?? true,
  }));
  const { busy, save } = useSave('transport');
  const submit = () => {
    const body = {
      registrationNumber: v.registrationNumber,
      description: orNull(v.description),
      capacity: Number(v.capacity),
      driverName: v.driverName,
      driverPhone: v.driverPhone,
      driverLicense: orNull(v.driverLicense),
      insuranceExpiry: orNull(v.insuranceExpiry),
      fitnessExpiry: orNull(v.fitnessExpiry),
    };
    return vehicle
      ? save(() => api.put(`/transport/vehicles/${vehicle.id}`, { ...body, isActive: v.isActive }), 'Vehicle updated')
      : save(() => api.post('/transport/vehicles', { ...body, campusId: v.campusId || preferred }), 'Vehicle added');
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={vehicle ? 'Edit vehicle' : 'Add a vehicle'}
      busy={busy}
      disabled={!v.registrationNumber.trim() || !(Number(v.capacity) > 0) || !v.driverName.trim() || !v.driverPhone.trim()}
      onSubmit={submit}
    >
      {!vehicle && <CampusField campuses={allowed} value={v.campusId || preferred} onChange={(campusId) => set({ campusId })} />}
      <Field id="vh-number" label="Registration number">
        <Input id="vh-number" value={v.registrationNumber} onChange={(e) => set({ registrationNumber: e.target.value })} />
      </Field>
      <Field id="vh-seats" label="Seats">
        <Input id="vh-seats" type="number" min="1" max="200" value={v.capacity} onChange={(e) => set({ capacity: e.target.value })} />
      </Field>
      <Field id="vh-description" label="Description (optional)" wide>
        <Input id="vh-description" value={v.description} onChange={(e) => set({ description: e.target.value })} placeholder="White Hiace" />
      </Field>
      <Field id="vh-driver" label="Driver name">
        <Input id="vh-driver" value={v.driverName} onChange={(e) => set({ driverName: e.target.value })} />
      </Field>
      <Field id="vh-phone" label="Driver phone">
        <Input id="vh-phone" type="tel" value={v.driverPhone} onChange={(e) => set({ driverPhone: e.target.value })} />
      </Field>
      <Field id="vh-license" label="Driving licence (optional)">
        <Input id="vh-license" value={v.driverLicense} onChange={(e) => set({ driverLicense: e.target.value })} />
      </Field>
      <Field id="vh-insurance" label="Insurance valid until (optional)">
        <Input id="vh-insurance" type="date" value={v.insuranceExpiry} onChange={(e) => set({ insuranceExpiry: e.target.value })} />
      </Field>
      <Field id="vh-fitness" label="Fitness valid until (optional)">
        <Input id="vh-fitness" type="date" value={v.fitnessExpiry} onChange={(e) => set({ fitnessExpiry: e.target.value })} />
      </Field>
      {vehicle && (
        <div className="flex items-center gap-2 pt-6">
          <Switch id="vh-active" checked={v.isActive} onCheckedChange={(isActive) => set({ isActive })} />
          <Label htmlFor="vh-active">In use</Label>
        </div>
      )}
    </FormDialog>
  );
}

/** Warns about papers that have run out or do so within 30 days. */
function PaperBadge({ label, date }: { label: string; date: string | null }) {
  if (!date) return null;
  const days = Math.round((Date.parse(date) - Date.parse(todayLocal())) / 86_400_000);
  if (days > 30) return null;
  return <Badge variant={days < 0 ? 'destructive' : 'warning'}>{days < 0 ? `${label} expired` : `${label} ends ${formatDate(date)}`}</Badge>;
}

export function VehiclesTab() {
  const { canAny } = useSession();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Vehicle | null>(null);
  const [removing, setRemoving] = useState<Vehicle | null>(null);
  const [tracking, setTracking] = useState<Vehicle | null>(null);
  const { save } = useSave('transport');
  const columns = useMemo<AppColumnDef<Vehicle>[]>(
    () => [
      {
        id: 'vehicle',
        header: 'Vehicle',
        meta: { sortField: 'registrationNumber' },
        cell: (c) => (
          <div className="space-y-1">
            <p className="font-medium">{c.row.original.registrationNumber}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.capacity} seats{c.row.original.description ? ` · ${c.row.original.description}` : ''}
            </p>
            <div className="flex flex-wrap gap-1">
              {!c.row.original.isActive && <Badge variant="muted">Not in use</Badge>}
              <PaperBadge label="Insurance" date={c.row.original.insuranceExpiry} />
              <PaperBadge label="Fitness" date={c.row.original.fitnessExpiry} />
            </div>
          </div>
        ),
      },
      {
        id: 'driver',
        header: 'Driver',
        cell: (c) => (
          <div>
            <p>{c.row.original.driverName}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.driverPhone}</p>
          </div>
        ),
      },
      { id: 'routes', header: 'Routes', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.routes.map((r) => r.name).join(', ') || '—' },
      { id: 'position', header: 'Last position', meta: { className: 'hidden lg:table-cell' }, cell: (c) => <LastPosition at={c.row.original.lastLocation} /> },
      {
        id: 'actions',
        header: '',
        cell: (c) => (
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" aria-label={`Tracking of ${c.row.original.registrationNumber}`} onClick={() => setTracking(c.row.original)}>
              <MapPin />
            </Button>
            {canAny('transport:edit') && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Edit ${c.row.original.registrationNumber}`}
                onClick={() => {
                  setEditing(c.row.original);
                  setOpen(true);
                }}
              >
                <Pencil />
              </Button>
            )}
            {canAny('transport:delete') && c.row.original.routes.length === 0 && (
              <Button size="sm" variant="ghost" aria-label={`Delete ${c.row.original.registrationNumber}`} onClick={() => setRemoving(c.row.original)}>
                <Trash2 />
              </Button>
            )}
          </div>
        ),
      },
    ],
    [canAny],
  );
  return (
    <div className="space-y-3">
      {canAny('transport:create') && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add vehicle
          </Button>
        </div>
      )}
      <DataTable endpoint="/transport/vehicles" queryKey={['transport', 'vehicles']} columns={columns} searchPlaceholder="Registration or driver…" emptyTitle="No vehicles" />
      <VehicleDialog vehicle={editing} open={open} onOpenChange={setOpen} />
      <TrackersDialog vehicle={tracking} onClose={() => setTracking(null)} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete this vehicle?"
        description={removing?.registrationNumber}
        confirmLabel="Delete vehicle"
        destructive
        onConfirm={() => save(() => api.delete(`/transport/vehicles/${removing!.id}`), 'Vehicle deleted', 'Could not delete the vehicle.')}
      />
    </div>
  );
}

// ── Routes ───────────────────────────────────────────────────────────────────

interface StopForm {
  id: string | null;
  name: string;
  pickupTime: string;
  dropTime: string;
  fare: string;
}
const emptyStop = (): StopForm => ({ id: null, name: '', pickupTime: '', dropTime: '', fare: '' });

function RouteDialog({ route, open, onOpenChange }: { route: Route | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { allowed, preferred } = useCampusesWith('transport:create');
  const [v, set] = useDialogState(open, () => ({
    campusId: route?.campusId ?? preferred,
    name: route?.name ?? '',
    vehicleId: route?.vehicleId ?? '',
    isActive: route?.isActive ?? true,
    stops: route ? route.stops.map((s): StopForm => ({ id: s.id, name: s.name, pickupTime: s.pickupTime ?? '', dropTime: s.dropTime ?? '', fare: String(s.fare) })) : [emptyStop()],
  }));
  const campusId = v.campusId || preferred;
  const vehicles = useQuery({ queryKey: ['transport', 'vehicle-options', campusId], queryFn: () => api.get<{ items: Vehicle[] }>('/transport/vehicles', { campusId, pageSize: 100 }), enabled: open && !!campusId });
  const { busy, save } = useSave('transport');
  const setStop = (i: number, patch: Partial<StopForm>) => set({ stops: v.stops.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const submit = () => {
    const body = { name: v.name, vehicleId: v.vehicleId || null, stops: v.stops.map((s) => ({ ...s, fare: Number(s.fare) })) };
    return route
      ? save(() => api.put(`/transport/routes/${route.id}`, { ...body, isActive: v.isActive }), 'Route updated')
      : save(() => api.post('/transport/routes', { ...body, campusId }), 'Route added');
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={route ? 'Edit route' : 'Add a route'}
      description="List the stops in the order the vehicle reaches them. The fare is per month."
      busy={busy}
      disabled={!v.name.trim() || v.stops.length === 0 || v.stops.some((s) => !s.name.trim() || s.fare === '')}
      onSubmit={submit}
    >
      {!route && <CampusField campuses={allowed} value={campusId} onChange={(id) => set({ campusId: id, vehicleId: '' })} />}
      <Field id="rt-name" label="Route name">
        <Input id="rt-name" value={v.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field id="rt-vehicle" label="Vehicle">
        <NativeSelect id="rt-vehicle" value={v.vehicleId} onChange={(e) => set({ vehicleId: e.target.value })}>
          <option value="">Not chosen yet</option>
          {(vehicles.data?.items ?? [])
            .filter((x) => x.isActive || x.id === route?.vehicleId)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.registrationNumber} · {x.capacity} seats
              </option>
            ))}
        </NativeSelect>
      </Field>
      <div className="space-y-3 sm:col-span-2">
        {v.stops.map((s, i) => (
          <div key={s.id ?? `new-${i}`} className="grid grid-cols-[1fr_1fr_1fr_2.25rem] items-end gap-2 rounded-md border p-3">
            <div className="col-span-4 grid gap-1">
              <Label htmlFor={`st-name-${i}`} className="text-xs">
                Stop {i + 1}
              </Label>
              <Input id={`st-name-${i}`} value={s.name} onChange={(e) => setStop(i, { name: e.target.value })} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`st-pick-${i}`} className="text-xs">
                Pick-up
              </Label>
              <Input id={`st-pick-${i}`} type="time" className="px-2" value={s.pickupTime} onChange={(e) => setStop(i, { pickupTime: e.target.value })} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`st-drop-${i}`} className="text-xs">
                Drop
              </Label>
              <Input id={`st-drop-${i}`} type="time" className="px-2" value={s.dropTime} onChange={(e) => setStop(i, { dropTime: e.target.value })} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`st-fare-${i}`} className="text-xs">
                Fare
              </Label>
              <Input id={`st-fare-${i}`} type="number" min="0" step="0.01" value={s.fare} onChange={(e) => setStop(i, { fare: e.target.value })} />
            </div>
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove stop ${i + 1}`} disabled={v.stops.length === 1} onClick={() => set({ stops: v.stops.filter((_, j) => j !== i) })}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => set({ stops: [...v.stops, emptyStop()] })}>
          <Plus /> Add stop
        </Button>
      </div>
      {route && (
        <div className="flex items-center gap-2 sm:col-span-2">
          <Switch id="rt-active" checked={v.isActive} onCheckedChange={(isActive) => set({ isActive })} />
          <Label htmlFor="rt-active">Active</Label>
        </div>
      )}
    </FormDialog>
  );
}

export function RoutesTab() {
  const { canAny } = useSession();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Route | null>(null);
  const [removing, setRemoving] = useState<Route | null>(null);
  const { save } = useSave('transport');
  const columns = useMemo<AppColumnDef<Route>[]>(
    () => [
      {
        id: 'name',
        header: 'Route',
        meta: { sortField: 'name' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.name}</p>
            <p className="line-clamp-2 max-w-xs text-xs text-muted-foreground">{c.row.original.stops.map((s) => s.name).join(' → ')}</p>
            {!c.row.original.isActive && <Badge variant="muted">Inactive</Badge>}
          </div>
        ),
      },
      {
        id: 'vehicle',
        header: 'Vehicle',
        meta: { className: 'hidden md:table-cell' },
        cell: (c) =>
          c.row.original.vehicle ? (
            <div>
              <p>{c.row.original.vehicle.registrationNumber}</p>
              <p className="text-xs text-muted-foreground">
                {c.row.original.vehicle.driverName} · {c.row.original.vehicle.driverPhone}
              </p>
              <p className="text-xs">
                <LastPosition at={c.row.original.vehicle.lastLocation} />
              </p>
            </div>
          ) : (
            <Badge variant="warning">No vehicle</Badge>
          ),
      },
      {
        id: 'seats',
        header: 'Students',
        meta: { className: 'text-right' },
        cell: (c) => (
          <span className="tabular-nums">
            {c.row.original.seatsTaken}
            {c.row.original.vehicle ? ` of ${c.row.original.vehicle.capacity}` : ''}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => {
          const r = c.row.original;
          return (
            <div className="flex flex-wrap justify-end">
              {canAny('transport:export') && (
                <Button size="sm" variant="ghost" aria-label={`Download students of ${r.name}`} onClick={() => void downloadFile(`/transport/routes/${r.id}/export`, {}, 'route.csv').catch((e: unknown) => toast.error(errorText(e, 'Could not download the list.')))}>
                  <Download />
                </Button>
              )}
              {canAny('transport:edit') && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Edit ${r.name}`}
                  onClick={() => {
                    setEditing(r);
                    setOpen(true);
                  }}
                >
                  <Pencil />
                </Button>
              )}
              {canAny('transport:delete') && r.seatsTaken === 0 && (
                <Button size="sm" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => setRemoving(r)}>
                  <Trash2 />
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [canAny],
  );
  return (
    <div className="space-y-3">
      {canAny('transport:create') && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add route
          </Button>
        </div>
      )}
      <DataTable endpoint="/transport/routes" queryKey={['transport', 'routes']} columns={columns} searchPlaceholder="Route or stop…" emptyTitle="No routes" emptyDescription="Add a vehicle, then a route with its stops." />
      <RouteDialog route={editing} open={open} onOpenChange={setOpen} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete this route?"
        description="A route that students have used before can’t be deleted."
        confirmLabel="Delete route"
        destructive
        onConfirm={() => save(() => api.delete(`/transport/routes/${removing!.id}`), 'Route deleted', 'Could not delete the route.')}
      />
    </div>
  );
}
