'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { NOTIFICATION_CHANNEL_LABELS, NOTIFICATION_EVENT_DEFS, type NotificationChannel, type NotificationEvent } from '@school/shared';
import { Button } from '@school/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Label, Switch } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useOpenNotification, type InboxPage } from '@/features/notifications/bell';

function Inbox() {
  const queryClient = useQueryClient();
  const open = useOpenNotification();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['notifications', 'inbox', unreadOnly, page],
    queryFn: () => api.get<InboxPage>('/notifications', { page, pageSize: 20, unread: unreadOnly || undefined }),
  });
  const readAll = async () => {
    await api.post('/notifications/read-all');
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    toast.success('All notifications marked as read');
  };
  const data = q.data;
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <CardTitle>Inbox</CardTitle>
          <CardDescription>{data ? (data.unread ? `${data.unread} unread` : 'Nothing unread') : ' '}</CardDescription>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <Switch id="unread-only" checked={unreadOnly} onCheckedChange={(v) => { setUnreadOnly(v); setPage(1); }} />
            <Label htmlFor="unread-only">Unread only</Label>
          </div>
          <Button variant="outline" size="sm" disabled={!data?.unread} onClick={() => void readAll()}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {q.isLoading ? (
          <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        ) : !data?.items.length ? (
          <EmptyState icon={Bell} title={unreadOnly ? 'No unread notifications' : 'No notifications yet'} description="Messages about your leave, payslips, approvals and school announcements appear here." />
        ) : (
          <ul aria-label="Notifications">
            {data.items.map((n) => (
              <li key={n.id} className="border-t first:border-t-0">
                <button type="button" onClick={() => void open(n)} className="flex w-full gap-3 px-5 py-3.5 text-left hover:bg-muted/50">
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-primary')} aria-hidden />
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className={cn('text-sm', !n.readAt && 'font-semibold')}>{n.title}</span>
                      <span className="text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</span>
                    </span>
                    <span className="block text-sm text-muted-foreground">{n.body}</span>
                    <span className="block text-xs text-muted-foreground">
                      {NOTIFICATION_EVENT_DEFS[n.event as NotificationEvent]?.label ?? 'Notification'}
                      {!n.readAt && ' · Unread'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {data && data.pageCount > 1 && (
          <div className="flex items-center justify-between border-t px-5 py-3 text-sm">
            <span className="text-muted-foreground">Page {data.page} of {data.pageCount}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <Button variant="outline" size="sm" disabled={page >= data.pageCount} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface Preferences {
  events: { event: NotificationEvent; channels: { channel: Exclude<NotificationChannel, 'IN_APP'>; isEnabled: boolean }[] }[];
}

function PreferencesCard() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['notifications', 'preferences'], queryFn: () => api.get<Preferences>('/notifications/preferences') });
  const toggle = async (event: NotificationEvent, channel: Exclude<NotificationChannel, 'IN_APP'>, isEnabled: boolean) => {
    try {
      const next = await api.put<Preferences>('/notifications/preferences', { preferences: [{ event, channel, isEnabled }] });
      queryClient.setQueryData(['notifications', 'preferences'], next);
    } catch (e) {
      toast.error(errorText(e, 'Could not save your choice.'));
    }
  };
  const channels = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>How you hear from us</CardTitle>
        <CardDescription>
          Notifications always appear in your inbox. Choose which also reach you by email, SMS or WhatsApp. A channel is only used when the school has
          switched it on and your profile has that contact.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <Skeleton className="h-48" />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 font-medium">Notification</th>
                {channels.map((c) => <th key={c} className="w-24 py-2 text-center font-medium">{NOTIFICATION_CHANNEL_LABELS[c]}</th>)}
              </tr>
            </thead>
            <tbody>
              {q.data?.events.map((e) => (
                <tr key={e.event} className="border-t">
                  <td className="py-3">
                    <p className="font-medium">{NOTIFICATION_EVENT_DEFS[e.event].label}</p>
                    <p className="text-xs text-muted-foreground">{NOTIFICATION_EVENT_DEFS[e.event].audience}</p>
                  </td>
                  {channels.map((c) => {
                    const pref = e.channels.find((x) => x.channel === c);
                    return (
                      <td key={c} className="text-center">
                        {pref ? (
                          <Switch
                            checked={pref.isEnabled}
                            onCheckedChange={(v) => void toggle(e.event, c, v)}
                            aria-label={`${NOTIFICATION_EVENT_DEFS[e.event].label} by ${NOTIFICATION_CHANNEL_LABELS[c]}`}
                          />
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

export default function NotificationsPage() {
  const { canAny } = useSession();
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Your messages from the school system, and how you'd like to receive them."
        actions={
          canAny('notifications:view') ? (
            <Button asChild variant="outline">
              <Link href="/notifications/manage">
                <Settings2 /> Manage notifications
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Tabs defaultValue="inbox">
        <TabsList>
          <TabsTrigger value="inbox">Inbox</TabsTrigger>
          <TabsTrigger value="preferences">Preferences</TabsTrigger>
        </TabsList>
        <TabsContent value="inbox" className="mt-4">
          <Inbox />
        </TabsContent>
        <TabsContent value="preferences" className="mt-4">
          <PreferencesCard />
        </TabsContent>
      </Tabs>
    </>
  );
}
