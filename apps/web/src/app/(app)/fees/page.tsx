'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BadgePercent, Banknote, CalendarClock, FileStack, Wallet } from 'lucide-react';
import { PAYMENT_METHOD_LABELS, periodLabel } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@school/ui/display';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/features/students/shared';
import { Money, studentName, useMoney } from '@/features/fees/shared';
import type { FeeOverview } from '@/features/fees/types';

function DailyChart({ daily }: { daily: FeeOverview['daily'] }) {
  const money = useMoney();
  const max = Math.max(...daily.map((d) => d.amount), 0);
  if (max <= 0) return <p className="py-10 text-center text-sm text-muted-foreground">No payments in the last 30 days.</p>;
  return (
    <div className="flex h-40 items-end gap-1" role="img" aria-label="Fees collected per day over the last 30 days">
      {daily.map((d) => (
        <div key={d.date} className="group relative flex-1">
          <div className="rounded-t bg-primary/70 transition-colors group-hover:bg-primary" style={{ height: `${Math.max((Math.max(d.amount, 0) / max) * 152, d.amount > 0 ? 3 : 0)}px` }} />
          <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded bg-popover px-2 py-1 text-xs shadow group-hover:block">
            {formatDate(d.date)}: {money(d.amount)}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function FeesOverviewPage() {
  const { canAny } = useSession();
  const money = useMoney();
  const query = useQuery({ queryKey: ['fees', 'overview'], queryFn: () => api.get<FeeOverview>('/fees/overview') });
  if (query.isLoading) return <Skeleton className="h-96" />;
  if (query.error || !query.data) return <Alert variant="destructive">{query.error?.message ?? 'Could not load the fee overview.'}</Alert>;
  const o = query.data;
  return (
    <>
      <PageHeader
        title="Fees"
        description={`Collections and dues from issued vouchers and recorded payments · ${formatDate(o.today)}`}
        actions={
          <div className="flex gap-2">
            {canAny('fees:view') && (
              <Button variant="outline" asChild>
                <Link href="/fees/defaulters">
                  <AlertTriangle /> Defaulters
                </Link>
              </Button>
            )}
            <Button asChild>
              <Link href="/fees/vouchers">
                <FileStack /> Vouchers
              </Link>
            </Button>
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Collected today" value={money(o.collectedToday)} icon={Banknote} tone="teal" />
        <StatCard label={`Collected in ${periodLabel(o.period)}`} value={money(o.collectedThisMonth)} icon={Wallet} hint="All receipts, net of reversals" />
        <StatCard label="Outstanding" value={money(o.outstanding)} icon={CalendarClock} tone="info" hint={`${o.openVouchers} open voucher(s)`} />
        <StatCard label="Overdue" value={money(o.overdue)} icon={AlertTriangle} tone="destructive" hint={`${o.overdueVouchers} voucher(s) past due`} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Collections, last 30 days</CardTitle>
          </CardHeader>
          <CardContent>
            <DailyChart daily={o.daily} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{periodLabel(o.period)}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Vouchers issued</span>
              <span className="font-medium tabular-nums">{o.thisMonth.vouchers}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Billed</span>
              <Money value={o.thisMonth.billed} className="font-medium" />
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Paid on these vouchers</span>
              <Money value={o.thisMonth.collected} className="font-medium" />
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Collection rate</span>
              <span className="font-medium tabular-nums">{o.thisMonth.collectionRate === null ? '—' : `${o.thisMonth.collectionRate}%`}</span>
            </div>
            {o.byMethod.length > 0 && (
              <div className="space-y-1 border-t pt-3">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">By method this month</p>
                {o.byMethod.map((m) => (
                  <div key={m.method} className="flex justify-between">
                    <span>{PAYMENT_METHOD_LABELS[m.method]}</span>
                    <Money value={m.amount} />
                  </div>
                ))}
              </div>
            )}
            {o.pendingConcessions > 0 && (
              <Link href="/fees/concessions" className="flex items-center gap-2 rounded-md bg-warning/10 p-2 text-sm hover:bg-warning/20">
                <BadgePercent className="size-4" /> {o.pendingConcessions} concession request(s) awaiting approval
              </Link>
            )}
          </CardContent>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Recent receipts</CardTitle>
        </CardHeader>
        <CardContent>
          {o.recentPayments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments recorded yet.</p>
          ) : (
            <ul className="divide-y text-sm">
              {o.recentPayments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/fees/vouchers/${p.voucher.id}`} className="min-w-0 hover:underline">
                    <span className="font-medium">{studentName(p.student)}</span>{' '}
                    <span className="text-muted-foreground">
                      · {p.receiptNumber} · {formatDate(p.paidOn)} · {PAYMENT_METHOD_LABELS[p.method]}
                      {p.reversalOfId ? ' · reversal' : ''}
                    </span>
                  </Link>
                  <Money value={p.amount} className={p.amount < 0 ? 'text-destructive' : 'font-medium'} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
