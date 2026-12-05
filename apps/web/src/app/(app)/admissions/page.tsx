'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, Inbox, MessageSquarePlus } from 'lucide-react';
import { toast } from 'sonner';
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  ENQUIRY_STATUSES,
  ENQUIRY_STATUS_LABELS,
  type ApplicationStatus,
  type EnquiryStatus,
} from '@school/shared';
import { Button } from '@school/ui/button';
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { NativeSelect } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { ApplicationDetailDialog, ApplicationDialog, EnquiryDialog, useCanAt } from '@/features/admissions/dialogs';
import { ApplicationStatusBadge, EnquiryStatusBadge, localToday, useAcademicOptions } from '@/features/students/shared';
import type { ApplicationRow, EnquiryRow } from '@/features/students/types';

function Pipeline({ active, onSelect }: { active: string; onSelect: (status: string) => void }) {
  const { campusId } = useSession();
  const pipeline = useQuery({
    queryKey: ['admissions', 'pipeline', campusId],
    queryFn: () => api.get<Partial<Record<ApplicationStatus, number>>>('/admissions/pipeline'),
  });
  if (pipeline.isLoading) return <Skeleton className="h-20" />;
  const counts = pipeline.data ?? {};
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
      {[['', 'All', total] as const, ...APPLICATION_STATUSES.map((s) => [s, APPLICATION_STATUS_LABELS[s], counts[s] ?? 0] as const)].map(([key, label, count]) => (
        <button
          key={key || 'all'}
          type="button"
          onClick={() => onSelect(key)}
          aria-pressed={active === key}
          className={cn(
            'rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            active === key && 'border-primary ring-1 ring-primary',
          )}
        >
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold tabular-nums">{count}</p>
        </button>
      ))}
    </div>
  );
}

function Applications({ onOpen }: { onOpen: (id: string) => void }) {
  const options = useAcademicOptions();
  const [status, setStatus] = useState('');
  const [classId, setClassId] = useState('');
  const [yearId, setYearId] = useState('');
  const columns = useMemo<AppColumnDef<ApplicationRow>[]>(
    () => [
      {
        id: 'applicationNumber',
        header: 'Application',
        meta: { sortField: 'applicationNumber', label: 'Application' },
        cell: (c) => (
          <div>
            <p className="font-medium">
              {c.row.original.firstName} {c.row.original.lastName}
            </p>
            <p className="text-xs text-muted-foreground">{c.row.original.applicationNumber}</p>
          </div>
        ),
      },
      { id: 'class', header: 'Class', cell: (c) => `${c.row.original.schoolClass.name} · ${c.row.original.academicYear.name}` },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden lg:table-cell' }, cell: (c) => c.row.original.campus.name },
      {
        id: 'guardian',
        header: 'Guardian',
        meta: { className: 'hidden md:table-cell' },
        cell: (c) => (
          <div>
            <p>
              {c.row.original.guardian.firstName} {c.row.original.guardian.lastName}
            </p>
            <p className="text-xs text-muted-foreground">{c.row.original.guardian.phone}</p>
          </div>
        ),
      },
      { id: 'status', header: 'Status', meta: { sortField: 'status' }, cell: (c) => <ApplicationStatusBadge status={c.row.original.status} /> },
      {
        id: 'createdAt',
        header: 'Submitted',
        meta: { sortField: 'createdAt', className: 'hidden sm:table-cell' },
        cell: (c) => <span className="text-muted-foreground">{formatRelative(c.row.original.createdAt)}</span>,
      },
    ],
    [],
  );
  return (
    <div className="space-y-4">
      <Pipeline active={status} onSelect={setStatus} />
      <DataTable
        endpoint="/admissions/applications"
        queryKey={['admissions', 'applications']}
        columns={columns}
        params={{ status: status || undefined, classId: classId || undefined, academicYearId: yearId || undefined }}
        searchPlaceholder="Search name or application number…"
        onRowClick={(r) => onOpen(r.id)}
        emptyTitle="No applications"
        emptyDescription="Applications appear here once submitted from an enquiry or directly."
        toolbar={
          <>
            <NativeSelect aria-label="Academic year" value={yearId} onChange={(e) => setYearId(e.target.value)} className="w-40">
              <option value="">All years</option>
              {options.data?.academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Class" value={classId} onChange={(e) => setClassId(e.target.value)} className="w-40">
              <option value="">All classes</option>
              {options.data?.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
    </div>
  );
}

function Enquiries({ onApply }: { onApply: (enquiry: EnquiryRow) => void }) {
  const canAt = useCanAt();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const update = useMutation({
    mutationFn: (v: { id: string; status: EnquiryStatus }) => api.patch(`/admissions/enquiries/${v.id}`, { status: v.status }),
    onSuccess: async () => {
      toast.success('Enquiry updated');
      await queryClient.invalidateQueries({ queryKey: ['admissions'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const today = localToday();
  const columns = useMemo<AppColumnDef<EnquiryRow>[]>(
    () => [
      {
        id: 'studentName',
        header: 'Student',
        meta: { sortField: 'studentName', label: 'Student' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.studentName}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.schoolClass?.name ?? 'Class not decided'}
              {c.row.original.source ? ` · ${c.row.original.source}` : ''}
            </p>
          </div>
        ),
      },
      {
        id: 'guardian',
        header: 'Guardian',
        cell: (c) => (
          <div>
            <p>{c.row.original.guardianName}</p>
            <a href={`tel:${c.row.original.phone}`} className="text-xs text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
              {c.row.original.phone}
            </a>
          </div>
        ),
      },
      { id: 'campus', header: 'Campus', meta: { className: 'hidden lg:table-cell' }, cell: (c) => c.row.original.campus.name },
      {
        id: 'followUpDate',
        header: 'Follow-up',
        meta: { sortField: 'followUpDate', className: 'hidden md:table-cell' },
        cell: (c) => {
          const d = c.row.original.followUpDate;
          if (!d) return <span className="text-muted-foreground">—</span>;
          const overdue = d < today && !['CONVERTED', 'CLOSED'].includes(c.row.original.status);
          return <span className={cn(overdue && 'font-medium text-destructive')}>{formatDate(d)}{overdue ? ' · overdue' : ''}</span>;
        },
      },
      {
        id: 'status',
        header: 'Status',
        meta: { sortField: 'status' },
        cell: (c) => {
          const e = c.row.original;
          if (!canAt(e.campusId, 'admissions:edit') || e.status === 'CONVERTED') return <EnquiryStatusBadge status={e.status} />;
          return (
            <NativeSelect
              aria-label={`Status of enquiry for ${e.studentName}`}
              value={e.status}
              className="h-8 w-36"
              disabled={update.isPending}
              onClick={(ev) => ev.stopPropagation()}
              onChange={(ev) => update.mutate({ id: e.id, status: ev.target.value as EnquiryStatus })}
            >
              {ENQUIRY_STATUSES.filter((s) => s !== 'CONVERTED').map((s) => (
                <option key={s} value={s}>
                  {ENQUIRY_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => {
          const e = c.row.original;
          if (e.status === 'CLOSED' || !canAt(e.campusId, 'admissions:create')) return null;
          return (
            <Button size="sm" variant="ghost" onClick={() => onApply(e)}>
              {e._count.applications > 0 ? 'Apply again' : 'Create application'}
            </Button>
          );
        },
      },
    ],
    [canAt, update, today, onApply],
  );
  return (
    <DataTable
      endpoint="/admissions/enquiries"
      queryKey={['admissions', 'enquiries']}
      columns={columns}
      params={{ status: status || undefined }}
      searchPlaceholder="Search name or phone…"
      emptyTitle="No enquiries"
      emptyDescription="Record walk-in and phone enquiries to track follow-ups."
      toolbar={
        <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
          <option value="">All statuses</option>
          {ENQUIRY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ENQUIRY_STATUS_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
      }
    />
  );
}

function AdmissionsInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { canAny } = useSession();
  const tab = params.get('tab') ?? 'applications';
  const openId = params.get('application');
  const [enquiryOpen, setEnquiryOpen] = useState(false);
  const [applyFor, setApplyFor] = useState<EnquiryRow | null | undefined>(undefined);

  const setParams = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    router.replace(`/admissions${p.size ? `?${p.toString()}` : ''}`);
  };
  const canCreate = canAny('admissions:create');

  return (
    <>
      <PageHeader
        title="Admissions"
        description="Enquiries, applications and the review pipeline. Approved applications are admitted into a section in one step."
        actions={
          canCreate && (
            <>
              <Button variant="outline" onClick={() => setEnquiryOpen(true)}>
                <MessageSquarePlus /> New enquiry
              </Button>
              <Button onClick={() => setApplyFor(null)}>
                <FilePlus2 /> New application
              </Button>
            </>
          )
        }
      />
      <Tabs value={tab} onValueChange={(t) => setParams({ tab: t })}>
        <TabsList>
          <TabsTrigger value="applications">Applications</TabsTrigger>
          <TabsTrigger value="enquiries">
            <Inbox className="size-4" /> Enquiries
          </TabsTrigger>
        </TabsList>
        <TabsContent value="applications">
          <Applications onOpen={(id) => setParams({ application: id })} />
        </TabsContent>
        <TabsContent value="enquiries">
          <Enquiries onApply={(e) => setApplyFor(e)} />
        </TabsContent>
      </Tabs>
      <EnquiryDialog open={enquiryOpen} onOpenChange={setEnquiryOpen} />
      <ApplicationDialog
        open={applyFor !== undefined}
        enquiry={applyFor ?? null}
        onOpenChange={(o) => !o && setApplyFor(undefined)}
        onCreated={(id) => setParams({ tab: 'applications', application: id })}
      />
      <ApplicationDetailDialog id={openId} onOpenChange={(o) => !o && setParams({ application: null })} />
    </>
  );
}

export default function AdmissionsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <AdmissionsInner />
    </Suspense>
  );
}
