'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, MapPin, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { openStreetMapUrl, timeAgoLabel } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Skeleton } from '@school/ui/display';
import { Input } from '@school/ui/form-controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@school/ui/overlays';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Field, useSave } from '@/features/operations/kit';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { LastLocation, Vehicle } from './types';

/** Last known position with the time, linking to OpenStreetMap. */
export function LastPosition({ at }: { at: LastLocation | null | undefined }) {
  if (!at) return <span className="text-muted-foreground">No position yet</span>;
  return (
    <a
      href={openStreetMapUrl(at.latitude, at.longitude)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
      title={new Date(at.recordedAt).toLocaleString()}
    >
      <MapPin className="size-3.5" />
      {timeAgoLabel(at.recordedAt)}
      {at.speedKmh != null && (
        <span className="text-muted-foreground"> · {Math.round(at.speedKmh)} km/h</span>
      )}
    </a>
  );
}

interface Tracker {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdBy: { firstName: string; lastName: string };
}

/** Tracking devices of a vehicle: register one (its token is shown once), or revoke it. */
export function TrackersDialog({
  vehicle,
  onClose,
}: {
  vehicle: Vehicle | null;
  onClose: () => void;
}) {
  const { canAny } = useSession();
  const canEdit = canAny('transport:edit');
  const [name, setName] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Tracker | null>(null);
  const { busy, save } = useSave('transport');
  const q = useQuery({
    queryKey: ['transport', 'trackers', vehicle?.id],
    queryFn: () =>
      api.get<{ items: Tracker[]; lastLocation: LastLocation | null }>(
        `/transport/vehicles/${vehicle!.id}/trackers`,
      ),
    enabled: vehicle !== null,
  });
  const endpoint =
    typeof window === 'undefined'
      ? '/api/v1/transport/locations'
      : `${window.location.origin}/api/v1/transport/locations`;
  const close = () => {
    setToken(null);
    setName('');
    onClose();
  };
  return (
    <>
      <Dialog open={vehicle !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Tracking · {vehicle?.registrationNumber}</DialogTitle>
            <DialogDescription>
              A GPS tracker or phone app in the vehicle sends its position with a device token.
            </DialogDescription>
          </DialogHeader>
          {q.isLoading && <Skeleton className="h-24" />}
          {q.data && (
            <div className="space-y-4 text-sm">
              <p>
                Last position: <LastPosition at={q.data.lastLocation} />
              </p>
              {token && (
                <Alert variant="warning" className="space-y-2">
                  <p className="font-medium">Copy this token now. It is shown only once.</p>
                  <div className="flex gap-2">
                    <Input
                      readOnly
                      value={token}
                      aria-label="Device token"
                      className="font-mono text-xs"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label="Copy token"
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(token)
                          .then(() => toast.success('Token copied'))
                      }
                    >
                      <Copy />
                    </Button>
                  </div>
                  <p className="text-xs">
                    The device sends <code>POST {endpoint}</code> with the header{' '}
                    <code>Authorization: Bearer &lt;token&gt;</code> and a JSON body such as{' '}
                    <code>
                      {
                        '{"latitude":31.5204,"longitude":74.3587,"speedKmh":30,"recordedAt":"2026-12-27T08:15:00Z"}'
                      }
                    </code>
                    , or <code>{'{"points":[…]}'}</code> with up to 100 positions.
                  </p>
                </Alert>
              )}
              <ul className="divide-y rounded-md border">
                {q.data.items.length === 0 && (
                  <li className="px-3 py-2 text-muted-foreground">No devices yet.</li>
                )}
                {q.data.items.map((d) => (
                  <li
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div>
                      <p className="font-medium">{d.name}</p>
                      <p className="text-xs text-muted-foreground">
                        Added {formatDate(d.createdAt.slice(0, 10))} by {d.createdBy.firstName}{' '}
                        {d.createdBy.lastName} ·{' '}
                        {d.lastSeenAt
                          ? `last sent ${timeAgoLabel(d.lastSeenAt)}`
                          : 'nothing sent yet'}
                      </p>
                    </div>
                    {d.revokedAt ? (
                      <Badge variant="muted">Revoked</Badge>
                    ) : (
                      canEdit && (
                        <Button size="sm" variant="ghost" onClick={() => setRevoking(d)}>
                          Revoke
                        </Button>
                      )
                    )}
                  </li>
                ))}
              </ul>
              {canEdit && (
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save(async () => {
                      const r = await api.post<{ token: string }>(
                        `/transport/vehicles/${vehicle!.id}/trackers`,
                        { name },
                      );
                      setToken(r.token);
                      setName('');
                    }, 'Device added');
                  }}
                >
                  <Field id="tr-name" label="New device name">
                    <Input
                      id="tr-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Dashboard GPS"
                    />
                  </Field>
                  <Button type="submit" loading={busy} disabled={!name.trim()}>
                    <Plus /> Add device
                  </Button>
                </form>
              )}
              <p className="text-xs text-muted-foreground">
                Not tested with a real tracker. Any device that can send HTTPS requests with this
                format works; positions are kept for a limited number of days.
              </p>
            </div>
          )}
          {q.error && (
            <Alert variant="destructive">{errorText(q.error, 'Could not load the devices.')}</Alert>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke this device?"
        description={`${revoking?.name ?? ''} can no longer send positions. Its earlier positions are kept.`}
        confirmLabel="Revoke"
        destructive
        onConfirm={() =>
          save(
            () => api.post(`/transport/trackers/${revoking!.id}/revoke`, {}),
            'Device revoked',
            'Could not revoke the device.',
          )
        }
      />
    </>
  );
}
