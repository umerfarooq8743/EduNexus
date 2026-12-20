'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { Button } from '@school/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api, type Paginated } from '@/lib/api';
import { formatRelative } from '@/lib/format';

export interface InboxItem {
  id: string;
  event: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}
export type InboxPage = Paginated<InboxItem> & { unread: number };

/** Opens a notification: marks it read, then follows its link if it has one. */
export function useOpenNotification() {
  const router = useRouter();
  const queryClient = useQueryClient();
  return async (n: InboxItem) => {
    if (!n.readAt) {
      await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    }
    if (n.link) router.push(n.link);
  };
}

export function NotificationBell() {
  const queryClient = useQueryClient();
  const open = useOpenNotification();
  const count = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api.get<{ unread: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  });
  const latest = useQuery({ queryKey: ['notifications', 'latest'], queryFn: () => api.get<InboxPage>('/notifications', { pageSize: 6 }) });
  const unread = count.data?.unread ?? 0;

  const readAll = async () => {
    await api.post('/notifications/read-all');
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  return (
    <Popover onOpenChange={(o) => o && void latest.refetch()}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white" aria-hidden>
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && (
            <Button variant="ghost" size="sm" onClick={() => void readAll()}>
              <CheckCheck /> Mark all read
            </Button>
          )}
        </div>
        <ul className="max-h-96 overflow-y-auto">
          {latest.data?.items.length ? (
            latest.data.items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => void open(n)} className="flex w-full gap-2 border-b px-3 py-2.5 text-left last:border-0 hover:bg-muted/60">
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-primary')} aria-hidden />
                  <span className="min-w-0 space-y-0.5">
                    <span className={cn('block truncate text-sm', !n.readAt && 'font-medium')}>{n.title}</span>
                    <span className="line-clamp-2 block text-xs text-muted-foreground">{n.body}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {formatRelative(n.createdAt)}
                      {!n.readAt && <span className="sr-only"> · unread</span>}
                    </span>
                  </span>
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-8 text-center text-sm text-muted-foreground">{latest.isLoading ? 'Loading…' : 'You’re all caught up.'}</li>
          )}
        </ul>
        <div className="border-t p-1.5">
          <Button asChild variant="ghost" size="sm" className="w-full">
            <Link href="/notifications">See all notifications</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
