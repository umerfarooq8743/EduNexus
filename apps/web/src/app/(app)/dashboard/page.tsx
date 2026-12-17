'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity,
  Building2,
  CalendarDays,
  DoorOpen,
  GraduationCap,
  Network,
  UserCheck,
  type Users,
} from 'lucide-react';
import {
  AUDIT_ACTION_LABELS,
  HOLIDAY_TYPE_LABELS,
  labelFor,
  type AuditAction,
  type HolidayType,
} from '@school/shared';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@school/ui/display';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/page-header';
import { formatDate, formatRelative } from '@/lib/format';
import { TodayWidgets } from '@/features/dashboard/today';
import { CampusComparisonCard } from '@/features/analytics/campus-comparison';

interface Overview {
  campuses:
    | {
        id: string;
        name: string;
        code: string;
        status: string;
        _count: { classes: number; sections: number; rooms: number };
      }[]
    | null;
  structure: {
    classes: number;
    sections: number;
    seatCapacity: number;
    subjects: number;
    rooms: number;
  } | null;
  users: Record<string, number> | null;
  academicYear: {
    name: string;
    startDate: string;
    endDate: string;
    currentTerm: { name: string; startDate: string; endDate: string } | null;
  } | null;
  upcomingHolidays:
    | {
        id: string;
        name: string;
        type: HolidayType;
        startDate: string;
        endDate: string;
        campus: { name: string } | null;
      }[]
    | null;
  recentActivity:
    | {
        id: string;
        action: string;
        entityType: string;
        summary: string | null;
        actorName: string | null;
        createdAt: string;
      }[]
    | null;
}

function Kpi({
  label,
  value,
  icon: Icon,
  hint,
  tone = 'primary',
}: {
  label: string;
  value: number | string;
  icon: typeof Users;
  hint?: string;
  tone?: 'primary' | 'violet' | 'teal' | 'info';
}) {
  const tones = {
    primary: 'from-primary/15 to-primary/5 text-primary',
    violet: 'from-violet/15 to-violet/5 text-violet',
    teal: 'from-teal/20 to-teal/5 text-[oklch(0.5_0.1_182)] dark:text-teal',
    info: 'from-info/15 to-info/5 text-info',
  };
  return (
    <Card className="group relative overflow-hidden transition-shadow hover:shadow-md">
      <CardContent className="flex items-start justify-between gap-4 p-5">
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <p className="text-3xl font-semibold tabular-nums tracking-tight">{value}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        <div
          className={`flex size-10 items-center justify-center rounded-xl bg-gradient-to-br ${tones[tone]}`}
        >
          <Icon className="size-5" />
        </div>
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const { user, campusId, selectedCampus } = useSession();
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', campusId],
    queryFn: () => api.get<Overview>('/dashboard/overview'),
  });

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const activeUsers = data?.users?.['ACTIVE'] ?? 0;
  const invitedUsers = data?.users?.['INVITED'] ?? 0;

  return (
    <>
      <PageHeader
        title={`${greeting}, ${user.firstName}`}
        description={
          <>
            Overview for{' '}
            <span className="font-medium text-foreground">
              {selectedCampus?.name ?? 'all your campuses'}
            </span>
            {data?.academicYear && (
              <>
                {' '}
                · Academic year {data.academicYear.name}
                {data.academicYear.currentTerm ? ` · ${data.academicYear.currentTerm.name}` : ''}
              </>
            )}
          </>
        }
      />

      <TodayWidgets />
      <CampusComparisonCard />

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[108px] rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {data?.campuses && (
            <Kpi
              label="Campuses"
              value={data.campuses.length}
              icon={Building2}
              hint={`${data.campuses.filter((c) => c.status === 'ACTIVE').length} active`}
            />
          )}
          {data?.structure && (
            <Kpi
              label="Classes"
              value={data.structure.classes}
              icon={GraduationCap}
              tone="violet"
              hint={`${data.structure.subjects} subjects offered`}
            />
          )}
          {data?.structure && (
            <Kpi
              label="Sections"
              value={data.structure.sections}
              icon={Network}
              tone="teal"
              hint={`${data.structure.seatCapacity.toLocaleString()} seats of capacity`}
            />
          )}
          {data?.users && (
            <Kpi
              label="Active users"
              value={activeUsers}
              icon={UserCheck}
              tone="info"
              hint={
                invitedUsers ? `${invitedUsers} invitation(s) pending` : 'No pending invitations'
              }
            />
          )}
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        {data?.campuses && data.campuses.length > 0 && (
          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>Campus structure</CardTitle>
              <CardDescription>Classes, sections and rooms configured per campus.</CardDescription>
            </CardHeader>
            <CardContent className="h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.campuses.map((c) => ({
                    name: c.code,
                    Classes: c._count.classes,
                    Sections: c._count.sections,
                    Rooms: c._count.rooms,
                  }))}
                  barGap={4}
                >
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis
                    dataKey="name"
                    tickLine={false}
                    axisLine={false}
                    fontSize={12}
                    stroke="var(--muted-foreground)"
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    fontSize={12}
                    stroke="var(--muted-foreground)"
                    allowDecimals={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
                    contentStyle={{
                      background: 'var(--popover)',
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="Classes"
                    fill="var(--chart-1)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="Sections"
                    fill="var(--chart-2)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="Rooms"
                    fill="var(--chart-3)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        )}

        {data?.upcomingHolidays && (
          <Card>
            <CardHeader>
              <CardTitle>Upcoming holidays</CardTitle>
              <CardDescription>Next scheduled closures.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.upcomingHolidays.length === 0 ? (
                <EmptyState icon={CalendarDays} title="No upcoming holidays" />
              ) : (
                data.upcomingHolidays.map((h) => (
                  <div key={h.id} className="flex items-center gap-3 rounded-lg border p-3">
                    <div className="flex size-11 shrink-0 flex-col items-center justify-center rounded-lg bg-primary/8 text-primary">
                      <span className="text-[10px] font-semibold uppercase">
                        {new Date(h.startDate).toLocaleString('en', {
                          month: 'short',
                          timeZone: 'UTC',
                        })}
                      </span>
                      <span className="text-base font-semibold leading-none">
                        {new Date(h.startDate).getUTCDate()}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{h.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {h.startDate === h.endDate
                          ? formatDate(h.startDate)
                          : `${formatDate(h.startDate)} – ${formatDate(h.endDate)}`}
                        {h.campus ? ` · ${h.campus.name}` : ''}
                      </p>
                    </div>
                    <Badge variant="secondary">{labelFor(HOLIDAY_TYPE_LABELS, h.type)}</Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}

        {data?.recentActivity && (
          <Card className="xl:col-span-3">
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Recent activity</CardTitle>
                <CardDescription>Latest changes recorded in the audit trail.</CardDescription>
              </div>
              <Link href="/audit-logs" className="text-sm font-medium text-primary hover:underline">
                View all
              </Link>
            </CardHeader>
            <CardContent>
              {data.recentActivity.length === 0 ? (
                <EmptyState icon={Activity} title="No activity yet" />
              ) : (
                <ul className="divide-y">
                  {data.recentActivity.map((a) => (
                    <li key={a.id} className="flex items-center gap-3 py-2.5">
                      <span className="size-2 shrink-0 rounded-full bg-gradient-to-br from-primary to-violet" />
                      <p className="min-w-0 flex-1 truncate text-sm">
                        <span className="font-medium">{a.actorName ?? 'System'}</span>{' '}
                        <span className="text-muted-foreground">
                          {a.summary ?? labelFor(AUDIT_ACTION_LABELS, a.action as AuditAction)}
                        </span>
                      </p>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatRelative(a.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}

        {!isLoading && data && !data.campuses && !data.structure && !data.recentActivity && (
          <Card className="xl:col-span-3">
            <EmptyState
              icon={DoorOpen}
              title="Your workspace is ready"
              description="Modules assigned to your role will appear here as they become available."
            />
          </Card>
        )}
      </div>
    </>
  );
}
