'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRightLeft,
  CalendarCheck,
  CircleSlash,
  GraduationCap,
  HeartPulse,
  History,
  LogOut,
  MoreHorizontal,
  Pencil,
  Phone,
  Plus,
  Star,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AUDIT_ACTION_LABELS,
  ENROLLMENT_STATUS_LABELS,
  GENDER_LABELS,
  GUARDIAN_RELATIONSHIP_LABELS,
  type AuditAction,
} from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Alert,
  Avatar,
  AvatarFallback,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@school/ui/display';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@school/ui/overlays';
import { initials } from '@school/ui/lib/utils';
import { api, ApiError } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/page-header';
import {
  AddGuardianDialog,
  EditStudentDialog,
  MedicalDialog,
  StatusDialog,
  TransferDialog,
  WithdrawDialog,
} from '@/features/students/profile-dialogs';
import {
  AttendanceBadge,
  AttendancePercent,
  DetailItem,
  formatAddress,
  localToday,
  shiftDate,
  StatCard,
  StudentStatusBadge,
} from '@/features/students/shared';
import type { StudentAttendanceReport, StudentProfile, TimelineEntry } from '@/features/students/types';

const CLOSED = ['WITHDRAWN', 'GRADUATED', 'TRANSFERRED_OUT'];

function age(dob: string) {
  const d = new Date(`${dob}T00:00:00Z`);
  const now = new Date();
  let years = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) years--;
  return years;
}

function AttendanceTab({ studentId }: { studentId: string }) {
  const to = localToday();
  const from = shiftDate(to, -120);
  const report = useQuery({
    queryKey: ['student', studentId, 'attendance', from, to],
    queryFn: () => api.get<StudentAttendanceReport>(`/attendance/students/${studentId}`, { from, to }),
  });
  if (report.isLoading) return <Skeleton className="h-64" />;
  if (report.error) return <Alert variant="destructive">{report.error.message}</Alert>;
  const data = report.data!;
  if (data.records.length === 0)
    return <EmptyState icon={CalendarCheck} title="No attendance recorded" description="Nothing has been marked in the last four months." />;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
      <Card>
        <CardHeader>
          <CardTitle>By month</CardTitle>
          <CardDescription>Last four months · present and late count as attended, half day as half.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.monthly.map((m) => (
            <div key={m.month} className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>{new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
                <AttendancePercent value={m.percentage} />
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={m.percentage ?? 0} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-gradient-to-r from-primary to-violet" style={{ width: `${m.percentage ?? 0}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">
                {m.counts.PRESENT ?? 0} present · {m.counts.ABSENT ?? 0} absent · {m.counts.LATE ?? 0} late · {m.counts.LEAVE ?? 0} leave
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recent days</CardTitle>
        </CardHeader>
        <CardContent className="max-h-[28rem] overflow-y-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Remarks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.records.slice(0, 60).map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">{formatDate(r.date)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <AttendanceBadge status={r.status} />
                      {r.pendingCorrection && <Badge variant="outline">Correction pending</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{r.remarks ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function TimelineTab({ studentId }: { studentId: string }) {
  const timeline = useQuery({
    queryKey: ['student', studentId, 'timeline'],
    queryFn: () => api.get<TimelineEntry[]>(`/students/${studentId}/timeline`),
  });
  if (timeline.isLoading) return <Skeleton className="h-64" />;
  if (!timeline.data?.length) return <EmptyState icon={History} title="No activity yet" />;
  return (
    <Card>
      <CardContent className="p-6">
        <ol className="relative space-y-6 border-l pl-6">
          {timeline.data.map((e) => (
            <li key={e.id} className="relative">
              <span className="absolute -left-[1.85rem] top-1 size-3 rounded-full border-2 border-background bg-primary" aria-hidden />
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{AUDIT_ACTION_LABELS[e.action as AuditAction] ?? e.action}</Badge>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(e.createdAt)} · {e.actorName ?? 'System'}
                </span>
              </div>
              {e.summary && <p className="mt-1 text-sm">{e.summary}</p>}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

export default function StudentProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<null | 'edit' | 'transfer' | 'withdraw' | 'status' | 'guardian' | 'medical'>(null);
  const [unlink, setUnlink] = useState<{ id: string; name: string } | null>(null);
  const profile = useQuery({ queryKey: ['student', id], queryFn: () => api.get<StudentProfile>(`/students/${id}`), retry: false });

  const makePrimary = useMutation({
    mutationFn: (g: StudentProfile['guardians'][number]) =>
      api.patch(`/students/${id}/guardians/${g.guardian.id}`, {
        relationship: g.relationship,
        isPrimary: true,
        isEmergencyContact: g.isEmergencyContact,
        canPickUp: g.canPickUp,
        receivesCommunication: g.receivesCommunication,
      }),
    onSuccess: async () => {
      toast.success('Primary contact updated');
      await queryClient.invalidateQueries({ queryKey: ['student', id] });
    },
    onError: (e) => toast.error(e.message),
  });

  if (profile.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-28" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      </div>
    );
  }
  if (profile.error) {
    const notFound = profile.error instanceof ApiError && profile.error.status === 404;
    return (
      <EmptyState
        icon={UserRound}
        title={notFound ? 'Student not found' : 'Could not load this student'}
        description={notFound ? 'The student does not exist or is outside your access.' : profile.error.message}
        action={
          <Button variant="outline" asChild>
            <Link href="/students">Back to students</Link>
          </Button>
        }
      />
    );
  }
  const s = profile.data!;
  const closed = CLOSED.includes(s.status);
  const canEdit = can('students:edit') && !closed;
  const current = s.currentEnrollment;

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" asChild className="-ml-2">
        <Link href="/students">
          <ArrowLeft /> Students
        </Link>
      </Button>

      <Card className="overflow-hidden">
        <div className="h-20 bg-gradient-to-r from-primary/15 via-violet/10 to-teal/10" />
        <CardContent className="-mt-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-end gap-4">
            <Avatar className="size-20 border-4 border-background text-xl shadow-sm">
              <AvatarFallback>{initials(s.firstName, s.lastName)}</AvatarFallback>
            </Avatar>
            <div className="space-y-1 pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight">
                  {s.firstName} {s.lastName}
                </h1>
                <StudentStatusBadge status={s.status} />
              </div>
              <p className="text-sm text-muted-foreground">
                {s.admissionNumber} · {current ? `${current.schoolClass.name} – ${current.section.name}` : 'Not enrolled'} · {s.campus.name}
              </p>
            </div>
          </div>
          {canEdit && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setDialog('edit')}>
                <Pencil /> Edit
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {current && (
                    <DropdownMenuItem onSelect={() => setDialog('transfer')}>
                      <ArrowRightLeft /> Transfer section or campus
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => setDialog('status')}>
                    <CircleSlash /> Change status
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDialog('withdraw')}>
                    <LogOut /> Leaving the school
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </CardContent>
      </Card>

      {closed && <Alert>This student has left the school. The record is kept for history and is read-only.</Alert>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Attendance"
          value={<AttendancePercent value={s.attendance?.percentage ?? null} />}
          icon={CalendarCheck}
          tone="teal"
          hint={s.attendance ? `${s.attendance.total} days recorded in ${s.attendance.academicYear.name}` : 'No attendance this year'}
        />
        <StatCard label="Class" value={current ? `${current.schoolClass.name} – ${current.section.name}` : '—'} icon={GraduationCap} hint={current?.rollNumber ? `Roll no. ${current.rollNumber}` : undefined} />
        <StatCard label="Guardians" value={s.guardians.length} icon={Users} tone="violet" hint={s.guardians[0] ? `Primary: ${s.guardians[0].guardian.firstName} ${s.guardians[0].guardian.lastName}` : undefined} />
        <StatCard label="Age" value={age(s.dateOfBirth)} icon={UserRound} tone="info" hint={`Born ${formatDate(s.dateOfBirth)}`} />
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="guardians">Guardians</TabsTrigger>
          <TabsTrigger value="academics">Enrollment history</TabsTrigger>
          {can('student_attendance:view') && <TabsTrigger value="attendance">Attendance</TabsTrigger>}
          {s.canViewMedical && <TabsTrigger value="medical">Medical</TabsTrigger>}
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Personal details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem label="Gender">{GENDER_LABELS[s.gender]}</DetailItem>
                <DetailItem label="Date of birth">{formatDate(s.dateOfBirth)}</DetailItem>
                <DetailItem label="National ID / B-Form">{s.nationalId}</DetailItem>
                <DetailItem label="Nationality">{s.nationality}</DetailItem>
                <DetailItem label="Religion">{s.religion}</DetailItem>
                <DetailItem label="Email">{s.email}</DetailItem>
                <DetailItem label="Phone">{s.phone}</DetailItem>
                <DetailItem label="Address">{formatAddress(s.address)}</DetailItem>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Admission</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem label="Admission number">{s.admissionNumber}</DetailItem>
                <DetailItem label="Admission date">{formatDate(s.admissionDate)}</DetailItem>
                <DetailItem label="Campus">{s.campus.name}</DetailItem>
                <DetailItem label="Admission category">{s.admissionCategory?.label}</DetailItem>
                <DetailItem label="Application">
                  {s.application ? (
                    can('admissions:view') ? (
                      <Link className="text-primary hover:underline" href={`/admissions?application=${s.application.id}`}>
                        {s.application.applicationNumber}
                      </Link>
                    ) : (
                      s.application.applicationNumber
                    )
                  ) : (
                    'Direct registration'
                  )}
                </DetailItem>
                <DetailItem label="Previous school">
                  {s.previousSchool?.name ? `${s.previousSchool.name}${s.previousSchool.lastClass ? ` (${s.previousSchool.lastClass})` : ''}` : null}
                </DetailItem>
              </dl>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="guardians" className="space-y-4">
          {canEdit && can('guardians:create') && (
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => setDialog('guardian')}>
                <Plus /> Add guardian
              </Button>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {s.guardians.map((g) => (
              <Card key={g.guardian.id}>
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Avatar>
                        <AvatarFallback>{initials(g.guardian.firstName, g.guardian.lastName)}</AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="font-medium">
                          {g.guardian.firstName} {g.guardian.lastName}
                        </p>
                        <p className="text-xs text-muted-foreground">{GUARDIAN_RELATIONSHIP_LABELS[g.relationship]}</p>
                      </div>
                    </div>
                    {g.isPrimary ? (
                      <Badge variant="default">
                        <Star /> Primary
                      </Badge>
                    ) : (
                      canEdit &&
                      can('guardians:edit') && (
                        <Button size="sm" variant="ghost" onClick={() => makePrimary.mutate(g)} loading={makePrimary.isPending && makePrimary.variables?.guardian.id === g.guardian.id}>
                          Make primary
                        </Button>
                      )
                    )}
                  </div>
                  <dl className="grid gap-3 sm:grid-cols-2">
                    <DetailItem label="Phone">
                      <a className="inline-flex items-center gap-1 text-primary hover:underline" href={`tel:${g.guardian.phone}`}>
                        <Phone className="size-3" /> {g.guardian.phone}
                      </a>
                    </DetailItem>
                    <DetailItem label="Email">{g.guardian.email}</DetailItem>
                    <DetailItem label="Occupation">{g.guardian.occupation}</DetailItem>
                    <DetailItem label="Alternate phone">{g.guardian.alternatePhone}</DetailItem>
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1">
                      {g.isEmergencyContact && <Badge variant="secondary">Emergency contact</Badge>}
                      {g.canPickUp && <Badge variant="secondary">Can pick up</Badge>}
                      {g.receivesCommunication && <Badge variant="secondary">Receives messages</Badge>}
                    </div>
                    {canEdit && can('guardians:delete') && s.guardians.length > 1 && (
                      <Button size="icon-sm" variant="ghost" aria-label={`Unlink ${g.guardian.firstName}`} onClick={() => setUnlink({ id: g.guardian.id, name: `${g.guardian.firstName} ${g.guardian.lastName}` })}>
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="academics">
          <Card>
            <CardHeader>
              <CardTitle>Placement history</CardTitle>
              <CardDescription>Promotions, transfers and withdrawals close a placement and open a new one — nothing is overwritten.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Academic year</TableHead>
                    <TableHead>Class</TableHead>
                    <TableHead>Campus</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead>Outcome</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {s.enrollments.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="font-medium">{e.academicYear.name}</TableCell>
                      <TableCell>
                        {e.schoolClass.name} – {e.section.name}
                        {e.rollNumber ? <span className="text-muted-foreground"> · #{e.rollNumber}</span> : null}
                      </TableCell>
                      <TableCell>{e.campus.name}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {formatDate(e.startDate)} – {e.endDate ? formatDate(e.endDate) : 'present'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={e.status === 'ACTIVE' ? 'success' : 'secondary'}>{ENROLLMENT_STATUS_LABELS[e.status]}</Badge>
                        {e.endReason && <p className="mt-1 text-xs text-muted-foreground">{e.endReason}</p>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="attendance">
          <AttendanceTab studentId={id} />
        </TabsContent>

        {s.canViewMedical && (
          <TabsContent value="medical">
            <Card>
              <CardHeader className="flex flex-row items-start justify-between">
                <div className="space-y-1.5">
                  <CardTitle className="flex items-center gap-2">
                    <HeartPulse className="size-4 text-destructive" /> Medical information
                  </CardTitle>
                  <CardDescription>Restricted to authorized staff.</CardDescription>
                </div>
                {can('student_medical:edit') && !closed && (
                  <Button variant="outline" size="sm" onClick={() => setDialog('medical')}>
                    <Pencil /> {s.medical ? 'Edit' : 'Add'}
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                {s.medical ? (
                  <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <DetailItem label="Blood group">{s.medical.bloodGroup}</DetailItem>
                    <DetailItem label="Allergies">{s.medical.allergies}</DetailItem>
                    <DetailItem label="Conditions">{s.medical.conditions}</DetailItem>
                    <DetailItem label="Medications">{s.medical.medications}</DetailItem>
                    <DetailItem label="Doctor">{s.medical.doctorName}</DetailItem>
                    <DetailItem label="Doctor phone">{s.medical.doctorPhone}</DetailItem>
                    <DetailItem label="Notes">{s.medical.notes}</DetailItem>
                  </dl>
                ) : (
                  <p className="text-sm text-muted-foreground">No medical information recorded.</p>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}

        <TabsContent value="timeline">
          <TimelineTab studentId={id} />
        </TabsContent>
      </Tabs>

      <EditStudentDialog student={s} open={dialog === 'edit'} onOpenChange={(o) => setDialog(o ? 'edit' : null)} />
      <TransferDialog student={s} open={dialog === 'transfer'} onOpenChange={(o) => setDialog(o ? 'transfer' : null)} />
      <WithdrawDialog student={s} open={dialog === 'withdraw'} onOpenChange={(o) => setDialog(o ? 'withdraw' : null)} />
      <StatusDialog student={s} open={dialog === 'status'} onOpenChange={(o) => setDialog(o ? 'status' : null)} />
      <AddGuardianDialog student={s} open={dialog === 'guardian'} onOpenChange={(o) => setDialog(o ? 'guardian' : null)} />
      {s.canViewMedical && <MedicalDialog student={s} medical={s.medical} open={dialog === 'medical'} onOpenChange={(o) => setDialog(o ? 'medical' : null)} />}
      <ConfirmDialog
        open={unlink !== null}
        onOpenChange={(o) => !o && setUnlink(null)}
        title="Unlink guardian?"
        description={`${unlink?.name ?? ''} will no longer be linked to this student. The guardian record itself is kept.`}
        confirmLabel="Unlink"
        destructive
        onConfirm={async () => {
          await api.delete(`/students/${id}/guardians/${unlink!.id}`);
          toast.success('Guardian unlinked');
          await queryClient.invalidateQueries({ queryKey: ['student', id] });
        }}
      />
    </div>
  );
}
