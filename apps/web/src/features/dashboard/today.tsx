'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpenCheck,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  HandCoins,
  UserCheck,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { EXAM_TYPE_LABELS, WEEKDAYS, labelFor, type ExamType, type Weekday } from '@school/shared';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@school/ui/display';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { EmptyState } from '@/components/page-header';
import { StatCard } from '@/features/students/shared';
import { useMoney } from '@/features/fees/shared';
import type { AnalyticsOverview } from '@/features/analytics/types';
import type { TimetableLesson, TimetableShift } from '@/features/timetable/shared';

interface Today {
  today: string | null;
  attendance: {
    campus: { marked: number; absent: number; rate: number | null; sectionsMarked: number; sectionsTotal: number } | null;
    mySections: { id: string; name: string; students: number; marked: number }[] | null;
  } | null;
  admissions: { submitted: number; underReview: number; readyToAdmit: number; waitlisted: number } | null;
  staff: { employees: number; marked: number; present: number; absent: number; onLeave: number } | null;
  leave: { pending: number } | null;
  payroll: { latest: { period: string; runs: number; net: number; gross: number; unpaid: number } | null; drafts: number } | null;
  exams: { id: string; name: string; type: ExamType; startDate: string; endDate: string; campus: { name: string } }[] | null;
}
interface FeeOverview {
  collectedToday: number;
  collectedThisMonth: number;
  outstanding: number;
  overdue: number;
  overdueVouchers: number;
  pendingConcessions: number;
}
interface MyTimetable {
  kind: 'teacher' | 'student' | 'none';
  entries: (TimetableLesson & { sectionName: string })[];
  shifts: TimetableShift[];
}

const monthLabel = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekdayOf = (iso: string): Weekday => {
  const sundayFirst = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return WEEKDAYS[(sundayFirst + 6) % 7]!;
};

function Tile({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  );
}

/**
 * Role-aware "today" section of the dashboard. Every tile is backed by an API that checks the
 * permission and campus scope on the server; tiles for modules the user can't see never render.
 */
export function TodayWidgets() {
  const { campusId, can } = useSession();
  const money = useMoney();
  const today = useQuery({ queryKey: ['dashboard', 'today', campusId], queryFn: () => api.get<Today>('/dashboard/today') });
  const fees = useQuery({ queryKey: ['dashboard', 'fees', campusId], queryFn: () => api.get<FeeOverview>('/fees/overview'), enabled: can('fees:view') });
  const inbox = useQuery({ queryKey: ['dashboard', 'approvals', campusId], queryFn: () => api.get<{ total: number }>('/approvals?box=inbox&pageSize=1') });
  const risk = useQuery({
    queryKey: ['dashboard', 'risk', campusId],
    queryFn: () => api.get<AnalyticsOverview>('/analytics/overview'),
    enabled: can('analytics:view'),
  });
  const mine = useQuery({ queryKey: ['timetable', 'mine'], queryFn: () => api.get<MyTimetable>('/timetables/mine'), enabled: can('timetable:view') });

  const t = today.data;
  const campusAttendance = t?.attendance?.campus;
  const mySections = t?.attendance?.mySections ?? null;
  const admissionsWaiting = t?.admissions ? t.admissions.submitted + t.admissions.underReview : 0;

  const periods = new Map((mine.data?.shifts ?? []).flatMap((s) => s.periods.map((p) => [p.id, p] as const)));
  const lessonsToday = t?.today
    ? (mine.data?.entries ?? [])
        .filter((e) => e.weekday === weekdayOf(t.today!))
        .map((e) => ({ ...e, period: periods.get(e.periodId) }))
        .sort((a, b) => (a.period?.startTime ?? '').localeCompare(b.period?.startTime ?? ''))
    : [];
  const showMyDay = mine.data?.kind === 'teacher' && (lessonsToday.length > 0 || (mySections?.length ?? 0) > 0);

  const tiles: ReactNode[] = [];
  if (campusAttendance) {
    tiles.push(
      <Tile key="att" href="/attendance?tab=overview">
        <StatCard
          label="Attendance today"
          value={campusAttendance.rate === null ? '—' : `${campusAttendance.rate.toFixed(1)}%`}
          icon={ClipboardList}
          tone="teal"
          hint={`${campusAttendance.sectionsMarked} of ${campusAttendance.sectionsTotal} sections marked · ${campusAttendance.absent} absent`}
        />
      </Tile>,
    );
  }
  if (fees.data) {
    tiles.push(
      <Tile key="fees" href="/fees">
        <StatCard label="Collected today" value={money(fees.data.collectedToday)} icon={Wallet} hint={`This month: ${money(fees.data.collectedThisMonth)}`} />
      </Tile>,
      <Tile key="due" href="/fees/defaulters">
        <StatCard
          label="Overdue fees"
          value={money(fees.data.overdue)}
          icon={AlertTriangle}
          tone="warning"
          hint={`${fees.data.overdueVouchers} vouchers · outstanding ${money(fees.data.outstanding)}`}
        />
      </Tile>,
    );
  }
  if (t?.admissions) {
    tiles.push(
      <Tile key="adm" href="/admissions">
        <StatCard
          label="Applications waiting"
          value={admissionsWaiting}
          icon={UserPlus}
          tone="violet"
          hint={`${t.admissions.readyToAdmit} ready to admit · ${t.admissions.waitlisted} waitlisted`}
        />
      </Tile>,
    );
  }
  if (t?.staff) {
    tiles.push(
      <Tile key="staff" href="/hr/attendance">
        <StatCard
          label="Staff present today"
          value={`${t.staff.present} of ${t.staff.employees}`}
          icon={UserCheck}
          tone="info"
          hint={`${t.staff.marked} marked · ${t.staff.absent} absent · ${t.staff.onLeave} on leave`}
        />
      </Tile>,
    );
  }
  if (t?.leave && t.leave.pending > 0) {
    tiles.push(
      <Tile key="leave" href="/hr/leave">
        <StatCard label="Leave to decide" value={t.leave.pending} icon={CalendarClock} tone="warning" hint="Pending leave requests" />
      </Tile>,
    );
  }
  if (t?.payroll) {
    tiles.push(
      <Tile key="pay" href="/payroll">
        <StatCard
          label="Payroll"
          value={t.payroll.latest ? money(t.payroll.latest.net) : '—'}
          icon={HandCoins}
          tone="violet"
          hint={
            t.payroll.latest
              ? `Net pay for ${monthLabel(t.payroll.latest.period)}${t.payroll.latest.unpaid ? ` · ${t.payroll.latest.unpaid} run(s) unpaid` : ''}${t.payroll.drafts ? ` · ${t.payroll.drafts} draft(s)` : ''}`
              : t.payroll.drafts
                ? `${t.payroll.drafts} draft run(s) to finalize`
                : 'No payroll finalized yet'
          }
        />
      </Tile>,
    );
  }
  if (risk.data) {
    tiles.push(
      <Tile key="risk" href="/analytics">
        <StatCard
          label="Students to watch"
          value={risk.data.levels.HIGH}
          icon={AlertTriangle}
          tone="destructive"
          hint={`High risk · ${risk.data.levels.MEDIUM} need attention`}
        />
      </Tile>,
    );
  }
  if (inbox.data) {
    tiles.push(
      <Tile key="inbox" href="/approvals">
        <StatCard label="Waiting for your approval" value={inbox.data.total} icon={ClipboardCheck} tone="primary" hint={inbox.data.total ? 'Open your approvals inbox' : 'Nothing waiting for you'} />
      </Tile>,
    );
  }

  return (
    <section aria-labelledby="today-heading" className="mb-6 space-y-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="today-heading" className="text-base font-semibold">
          Today{t?.today ? <span className="ml-2 text-sm font-normal text-muted-foreground">{formatDate(t.today)}</span> : null}
        </h2>
      </div>
      {tiles.length > 0 && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{tiles}</div>}

      {(showMyDay || (t?.exams && t.exams.length > 0)) && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          {showMyDay && (
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>My day</CardTitle>
                <CardDescription>Your lessons today from the published timetable, and registers still to mark.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-6 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-sm font-medium text-muted-foreground">Lessons</h3>
                  {lessonsToday.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No lessons today.</p>
                  ) : (
                    <ul className="divide-y rounded-lg border">
                      {lessonsToday.map((l) => (
                        <li key={l.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                          <span className="w-24 shrink-0 tabular-nums text-muted-foreground">
                            {l.period ? `${l.period.startTime}–${l.period.endTime}` : '—'}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-medium">{l.subject.name}</span>
                          <span className="shrink-0 text-muted-foreground">
                            {l.sectionName}
                            {l.room ? ` · ${l.room.name}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-medium text-muted-foreground">Attendance registers</h3>
                  {!mySections || mySections.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No sections assigned to you.</p>
                  ) : (
                    <ul className="divide-y rounded-lg border">
                      {mySections.map((s) => (
                        <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                          <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                          {s.marked > 0 ? (
                            <Badge variant="success">Marked</Badge>
                          ) : (
                            <Link href={`/attendance?tab=mark&section=${s.id}`} className="font-medium text-primary hover:underline">
                              Mark now
                            </Link>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
          {t?.exams && t.exams.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Upcoming exams</CardTitle>
                <CardDescription>Scheduled exams that haven’t finished.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {t.exams.map((e) => (
                    <li key={e.id}>
                      <Link href={`/exams/${e.id}`} className="flex items-center gap-3 rounded-lg border p-3 hover:bg-muted/40">
                        <BookOpenCheck className="size-4 shrink-0 text-primary" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{e.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {e.startDate === e.endDate ? formatDate(e.startDate) : `${formatDate(e.startDate)} – ${formatDate(e.endDate)}`} · {e.campus.name}
                          </p>
                        </div>
                        <Badge variant="secondary">{labelFor(EXAM_TYPE_LABELS, e.type)}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {!today.isLoading && tiles.length === 0 && !showMyDay && !(t?.exams && t.exams.length > 0) && (
        <Card>
          <EmptyState icon={ClipboardList} title="Nothing to show for today" description="Figures appear here for the modules your role can use." />
        </Card>
      )}
    </section>
  );
}
