'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  BROADCAST_STATUS_LABELS,
  DELIVERY_STATUS_LABELS,
  DELIVERY_STATUSES,
  NOTIFICATION_CHANNEL_LABELS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENT_DEFS,
  NOTIFICATION_EVENTS,
  type BroadcastStatus,
  type DeliveryStatus,
  type NotificationChannel,
  type NotificationEvent,
} from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect, Switch, Textarea } from '@school/ui/form-controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@school/ui/overlays';
import { ApiError, api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { DataTable, type AppColumnDef } from '@/components/data-table';

type Outbound = Exclude<NotificationChannel, 'IN_APP'>;
const eventLabel = (e: string) =>
  NOTIFICATION_EVENT_DEFS[e as NotificationEvent]?.label ?? 'Notification';

const BROADCAST_BADGE: Record<BroadcastStatus, 'info' | 'warning' | 'success' | 'muted'> = {
  SCHEDULED: 'info',
  SENDING: 'warning',
  SENT: 'success',
  CANCELLED: 'muted',
};
const DELIVERY_BADGE: Record<
  DeliveryStatus,
  'info' | 'warning' | 'success' | 'destructive' | 'muted'
> = {
  QUEUED: 'info',
  SENDING: 'warning',
  SENT: 'success',
  FAILED: 'destructive',
  SKIPPED: 'muted',
};

// ── Announcements ────────────────────────────────────────────────

interface BroadcastRow {
  id: string;
  title: string;
  body: string;
  campus: { id: string; name: string } | null;
  roles: { id: string; name: string }[];
  toGuardians: boolean;
  channels: NotificationChannel[];
  scheduledFor: string;
  status: BroadcastStatus;
  recipientCount: number;
  sentAt: string | null;
  createdBy: { firstName: string; lastName: string };
}

function NewAnnouncementDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { campuses, permissionsByCampus, campusId: selected } = useSession();
  const allowed = campuses.filter((c) =>
    permissionsByCampus[c.id]?.includes('notifications:create'),
  );
  const options = useQuery({
    queryKey: ['notifications', 'broadcast-options'],
    queryFn: () =>
      api.get<{ roles: { id: string; name: string }[] }>('/notification-broadcasts/options'),
    enabled: open,
  });
  const init = () => ({
    campusId: allowed.some((c) => c.id === selected) ? selected : (allowed[0]?.id ?? ''),
    title: '',
    body: '',
    roleIds: [] as string[],
    toGuardians: false,
    channels: ['IN_APP'] as NotificationChannel[],
    later: false,
    scheduledFor: '',
  });
  const [v, setV] = useState(init);
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  const toggle = <T,>(list: T[], x: T, on: boolean) =>
    on ? [...new Set([...list, x])] : list.filter((y) => y !== x);
  const orgWide = v.campusId === '';
  const save = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ status: BroadcastStatus; recipientCount: number }>(
        '/notification-broadcasts',
        {
          campusId: orgWide ? null : v.campusId,
          title: v.title.trim(),
          body: v.body.trim(),
          roleIds: v.roleIds,
          toGuardians: !orgWide && v.toGuardians,
          channels: v.channels,
          scheduledFor: v.later && v.scheduledFor ? new Date(v.scheduledFor).toISOString() : null,
        },
      );
      toast.success(
        res.status === 'SCHEDULED'
          ? 'Announcement scheduled'
          : `Announcement sent (${res.recipientCount} messages)`,
      );
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not send the announcement.'));
    } finally {
      setBusy(false);
    }
  };
  const canSave =
    v.title.trim() &&
    v.body.trim() &&
    v.channels.length &&
    (v.roleIds.length || (v.toGuardians && !orgWide)) &&
    (!v.later || v.scheduledFor);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New announcement</DialogTitle>
          <DialogDescription>
            Staff get it in their inbox (and by email or SMS if you choose). Guardians are reached
            by email, SMS or WhatsApp.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="b-campus">Campus</Label>
            <NativeSelect
              id="b-campus"
              value={v.campusId}
              onChange={(e) => setV({ ...v, campusId: e.target.value })}
            >
              {allowed.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="">Whole organization (needs organization-wide access)</option>
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="b-title">Title</Label>
            <Input
              id="b-title"
              maxLength={200}
              value={v.title}
              onChange={(e) => setV({ ...v, title: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="b-body">Message</Label>
            <Textarea
              id="b-body"
              rows={4}
              maxLength={2000}
              value={v.body}
              onChange={(e) => setV({ ...v, body: e.target.value })}
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Send to</legend>
            {options.isLoading ? (
              <Skeleton className="h-20" />
            ) : (
              <div className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto rounded-md border p-2">
                {options.data?.roles.map((r) => (
                  <label key={r.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={v.roleIds.includes(r.id)}
                      onCheckedChange={(on) =>
                        setV({ ...v, roleIds: toggle(v.roleIds, r.id, on === true) })
                      }
                    />
                    {r.name}
                  </label>
                ))}
              </div>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                disabled={orgWide}
                checked={!orgWide && v.toGuardians}
                onCheckedChange={(on) => setV({ ...v, toGuardians: on === true })}
              />
              Guardians of active students at this campus (those who receive communication)
            </label>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Channels</legend>
            <div className="flex flex-wrap gap-4">
              {NOTIFICATION_CHANNELS.map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={v.channels.includes(c)}
                    onCheckedChange={(on) =>
                      setV({ ...v, channels: toggle(v.channels, c, on === true) })
                    }
                  />
                  {NOTIFICATION_CHANNEL_LABELS[c]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Switch
                id="b-later"
                checked={v.later}
                onCheckedChange={(on) => setV({ ...v, later: on })}
              />
              <Label htmlFor="b-later">Send later</Label>
            </div>
            {v.later && (
              <Input
                type="datetime-local"
                aria-label="Send at"
                value={v.scheduledFor}
                onChange={(e) => setV({ ...v, scheduledFor: e.target.value })}
              />
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!canSave || busy} onClick={() => void save()}>
            {v.later ? 'Schedule' : 'Send now'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Announcements() {
  const queryClient = useQueryClient();
  const { canAny } = useSession();
  const [open, setOpen] = useState(false);
  const canCreate = canAny('notifications:create');
  const columns = useMemo<AppColumnDef<BroadcastRow>[]>(() => {
    const cancel = async (id: string) => {
      try {
        await api.post(`/notification-broadcasts/${id}/cancel`);
        toast.success('Announcement cancelled');
        await queryClient.invalidateQueries({ queryKey: ['notifications', 'broadcasts'] });
      } catch (e) {
        toast.error(errorText(e, 'Could not cancel the announcement.'));
      }
    };
    return [
      {
        id: 'title',
        header: 'Announcement',
        cell: ({ row }) => (
          <div className="max-w-md">
            <p className="font-medium">{row.original.title}</p>
            <p className="line-clamp-1 text-xs text-muted-foreground">{row.original.body}</p>
          </div>
        ),
      },
      {
        id: 'audience',
        header: 'Audience',
        meta: { className: 'hidden md:table-cell' },
        cell: ({ row }) => (
          <div className="text-sm">
            <p>
              {[
                ...row.original.roles.map((r) => r.name),
                ...(row.original.toGuardians ? ['Guardians'] : []),
              ].join(', ')}
            </p>
            <p className="text-xs text-muted-foreground">
              {row.original.campus?.name ?? 'Whole organization'} ·{' '}
              {row.original.channels.map((c) => NOTIFICATION_CHANNEL_LABELS[c]).join(', ')}
            </p>
          </div>
        ),
      },
      {
        id: 'when',
        header: 'When',
        meta: { className: 'hidden lg:table-cell' },
        cell: ({ row }) => (
          <span className="text-sm">
            {formatDateTime(row.original.sentAt ?? row.original.scheduledFor)}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <Badge variant={BROADCAST_BADGE[row.original.status]}>
              {BROADCAST_STATUS_LABELS[row.original.status]}
            </Badge>
            {row.original.status === 'SENT' && (
              <p className="text-xs text-muted-foreground">
                {row.original.recipientCount} messages
              </p>
            )}
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) =>
          canCreate && row.original.status === 'SCHEDULED' ? (
            <Button variant="outline" size="sm" onClick={() => void cancel(row.original.id)}>
              Cancel
            </Button>
          ) : null,
      },
    ];
  }, [canCreate, queryClient]);
  return (
    <>
      <DataTable<BroadcastRow>
        endpoint="/notification-broadcasts"
        queryKey={['notifications', 'broadcasts']}
        columns={columns}
        searchPlaceholder="Search announcements…"
        emptyTitle="No announcements yet"
        emptyDescription="Announcements you send or schedule appear here."
        toolbar={
          canCreate ? (
            <Button onClick={() => setOpen(true)}>
              <Plus /> New announcement
            </Button>
          ) : undefined
        }
      />
      <NewAnnouncementDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

// ── Delivery log ─────────────────────────────────────────────────

interface DeliveryRow {
  id: string;
  event: string;
  channel: Outbound;
  recipientName: string;
  recipient: string;
  subject: string | null;
  body: string;
  status: DeliveryStatus;
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
}

function DeliveryLog() {
  const [status, setStatus] = useState<DeliveryStatus | ''>('');
  const [channel, setChannel] = useState<Outbound | ''>('');
  const [event, setEvent] = useState<NotificationEvent | ''>('');
  const totals = useQuery({
    queryKey: ['notifications', 'delivery-totals'],
    queryFn: () =>
      api.get<{ totals: Partial<Record<DeliveryStatus, number>> }>('/notification-deliveries', {
        pageSize: 1,
      }),
  });
  const columns = useMemo<AppColumnDef<DeliveryRow>[]>(
    () => [
      {
        id: 'recipient',
        header: 'Recipient',
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.recipientName}</p>
            <p className="text-xs text-muted-foreground">{row.original.recipient}</p>
          </div>
        ),
      },
      {
        id: 'message',
        header: 'Message',
        meta: { className: 'hidden md:table-cell' },
        cell: ({ row }) => (
          <div className="max-w-md">
            <p className="text-sm">{row.original.subject ?? eventLabel(row.original.event)}</p>
            <p className="line-clamp-1 text-xs text-muted-foreground">{row.original.body}</p>
          </div>
        ),
      },
      {
        id: 'channel',
        header: 'Channel',
        cell: ({ row }) => NOTIFICATION_CHANNEL_LABELS[row.original.channel],
      },
      {
        id: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <div className="max-w-xs space-y-0.5">
            <Badge variant={DELIVERY_BADGE[row.original.status]}>
              {DELIVERY_STATUS_LABELS[row.original.status]}
            </Badge>
            {row.original.lastError && (
              <p className="text-xs text-muted-foreground">{row.original.lastError}</p>
            )}
          </div>
        ),
      },
      {
        id: 'time',
        header: 'Time',
        meta: { className: 'hidden lg:table-cell' },
        cell: ({ row }) => (
          <div className="text-sm">
            <p>{formatDateTime(row.original.sentAt ?? row.original.createdAt)}</p>
            {row.original.attempts > 1 && (
              <p className="text-xs text-muted-foreground">{row.original.attempts} attempts</p>
            )}
          </div>
        ),
      },
    ],
    [],
  );
  const t = totals.data?.totals ?? {};
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {DELIVERY_STATUSES.filter((s) => t[s])
          .map((s) => `${t[s]} ${DELIVERY_STATUS_LABELS[s].toLowerCase()}`)
          .join(' · ') || 'No messages yet.'}
      </p>
      <DataTable<DeliveryRow>
        endpoint="/notification-deliveries"
        queryKey={['notifications', 'deliveries']}
        columns={columns}
        params={{
          status: status || undefined,
          channel: channel || undefined,
          event: event || undefined,
        }}
        searchPlaceholder="Search by recipient or subject…"
        emptyTitle="No messages match"
        emptyDescription="Email, SMS and WhatsApp messages appear here with their delivery status. Addresses are partly hidden."
        toolbar={
          <div className="flex flex-wrap gap-2">
            <NativeSelect
              aria-label="Status"
              className="w-36"
              value={status}
              onChange={(e) => setStatus(e.target.value as DeliveryStatus | '')}
            >
              <option value="">All statuses</option>
              {DELIVERY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {DELIVERY_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Channel"
              className="w-36"
              value={channel}
              onChange={(e) => setChannel(e.target.value as Outbound | '')}
            >
              <option value="">All channels</option>
              {(['EMAIL', 'SMS', 'WHATSAPP'] as const).map((c) => (
                <option key={c} value={c}>
                  {NOTIFICATION_CHANNEL_LABELS[c]}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Notification"
              className="w-52"
              value={event}
              onChange={(e) => setEvent(e.target.value as NotificationEvent | '')}
            >
              <option value="">All notifications</option>
              {NOTIFICATION_EVENTS.map((e) => (
                <option key={e} value={e}>
                  {eventLabel(e)}
                </option>
              ))}
            </NativeSelect>
          </div>
        }
      />
    </div>
  );
}

// ── Settings ─────────────────────────────────────────────────────

interface ChannelSetting {
  channel: NotificationChannel;
  isEnabled: boolean;
  subject: string | null;
  body: string | null;
  defaultSubject: string;
  defaultBody: string;
  customized: boolean;
}
interface SettingsData {
  channels: Record<Outbound, { configured: boolean; provider: string; note: string }>;
  events: {
    event: NotificationEvent;
    label: string;
    audience: string;
    variables: string[];
    channels: ChannelSetting[];
  }[];
}

function WordingDialog({
  target,
  onClose,
}: {
  target: { event: SettingsData['events'][number]; setting: ChannelSetting } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [v, setV] = useState({ subject: '', body: '' });
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = target ? `${target.event.event}:${target.setting.channel}` : null;
  if (id !== key) {
    setKey(id);
    if (target)
      setV({
        subject: target.setting.subject ?? target.setting.defaultSubject,
        body: target.setting.body ?? target.setting.defaultBody,
      });
  }
  if (!target) return null;
  const save = async (reset: boolean) => {
    setBusy(true);
    try {
      await api.put(`/notification-settings/${target.event.event}/${target.setting.channel}`, {
        isEnabled: target.setting.isEnabled,
        subject: reset || v.subject === target.setting.defaultSubject ? null : v.subject,
        body: reset || v.body === target.setting.defaultBody ? null : v.body,
      });
      toast.success(reset ? 'Default wording restored' : 'Wording saved');
      await queryClient.invalidateQueries({ queryKey: ['notifications', 'settings'] });
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not save the wording.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {target.event.label} · {NOTIFICATION_CHANNEL_LABELS[target.setting.channel]}
          </DialogTitle>
          <DialogDescription>
            Placeholders you can use: {target.event.variables.map((x) => `{{${x}}}`).join(', ')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="w-subject">
              {target.setting.channel === 'EMAIL' ? 'Subject' : 'Title'}
            </Label>
            <Input
              id="w-subject"
              maxLength={200}
              value={v.subject}
              onChange={(e) => setV({ ...v, subject: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="w-body">Message</Label>
            <Textarea
              id="w-body"
              rows={5}
              maxLength={2000}
              value={v.body}
              onChange={(e) => setV({ ...v, body: e.target.value })}
            />
          </div>
        </div>
        <DialogFooter>
          {target.setting.customized && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void save(true)}
              className="mr-auto"
            >
              Restore default
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !v.subject.trim() || !v.body.trim()}
            onClick={() => void save(false)}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Settings() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{
    event: SettingsData['events'][number];
    setting: ChannelSetting;
  } | null>(null);
  const q = useQuery({
    queryKey: ['notifications', 'settings'],
    queryFn: () => api.get<SettingsData>('/notification-settings'),
    retry: false,
  });
  const toggle = async (event: NotificationEvent, s: ChannelSetting, isEnabled: boolean) => {
    try {
      await api.put(`/notification-settings/${event}/${s.channel}`, {
        isEnabled,
        subject: s.subject,
        body: s.body,
      });
      await queryClient.invalidateQueries({ queryKey: ['notifications', 'settings'] });
    } catch (e) {
      toast.error(errorText(e, 'Could not change the setting.'));
    }
  };
  if (q.error) {
    return (
      <Alert>
        {q.error instanceof ApiError && q.error.status === 403
          ? 'Changing notification settings needs organization-wide access.'
          : errorText(q.error, 'Could not load the settings.')}
      </Alert>
    );
  }
  if (!q.data) return <Skeleton className="h-96" />;
  const columns = NOTIFICATION_CHANNELS;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {(['EMAIL', 'SMS', 'WHATSAPP'] as const).map((c) => {
          const s = q.data.channels[c];
          return (
            <Card key={c}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-base">
                  {NOTIFICATION_CHANNEL_LABELS[c]}
                  <Badge
                    variant={
                      s.configured ? (s.provider === 'log' ? 'warning' : 'success') : 'muted'
                    }
                  >
                    {s.configured
                      ? s.provider === 'log'
                        ? 'Development mode'
                        : 'Connected'
                      : 'Not set up'}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">{s.note}</CardContent>
            </Card>
          );
        })}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Events and channels</CardTitle>
          <CardDescription>
            Turn each channel on or off per event and adjust the wording. Changes apply to messages
            queued from now on.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 font-medium">Event</th>
                {columns.map((c) => (
                  <th key={c} className="w-28 py-2 text-center font-medium">
                    {NOTIFICATION_CHANNEL_LABELS[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.data.events.map((e) => (
                <tr key={e.event} className="border-t">
                  <td className="py-3 pr-3">
                    <p className="font-medium">{e.label}</p>
                    <p className="text-xs text-muted-foreground">{e.audience}</p>
                  </td>
                  {columns.map((c) => {
                    const s = e.channels.find((x) => x.channel === c);
                    if (!s)
                      return (
                        <td key={c} className="text-center text-xs text-muted-foreground">
                          —
                        </td>
                      );
                    return (
                      <td key={c} className="text-center">
                        <div className="flex items-center justify-center gap-1">
                          <Switch
                            checked={s.isEnabled}
                            onCheckedChange={(on) => void toggle(e.event, s, on)}
                            aria-label={`${e.label} by ${NOTIFICATION_CHANNEL_LABELS[c]}`}
                          />
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => setEditing({ event: e, setting: s })}
                            aria-label={`Edit ${NOTIFICATION_CHANNEL_LABELS[c]} wording for ${e.label}`}
                          >
                            <Pencil className={s.customized ? 'text-primary' : undefined} />
                          </Button>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <WordingDialog target={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

export default function ManageNotificationsPage() {
  const { canAny } = useSession();
  if (!canAny('notifications:view')) {
    return (
      <>
        <PageHeader title="Manage notifications" />
        <Alert>You don’t have access to notification management.</Alert>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title="Manage notifications"
        description="Send announcements, follow message delivery and choose how each event reaches people."
        actions={<Megaphone className="size-5 text-muted-foreground" aria-hidden />}
      />
      <Tabs defaultValue="announcements">
        <TabsList>
          <TabsTrigger value="announcements">Announcements</TabsTrigger>
          <TabsTrigger value="deliveries">Delivery log</TabsTrigger>
          {canAny('notifications:configure') && (
            <TabsTrigger value="settings">Settings</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="announcements" className="mt-4">
          <Announcements />
        </TabsContent>
        <TabsContent value="deliveries" className="mt-4">
          <DeliveryLog />
        </TabsContent>
        {canAny('notifications:configure') && (
          <TabsContent value="settings" className="mt-4">
            <Settings />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}
