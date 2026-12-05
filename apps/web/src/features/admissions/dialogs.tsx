'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_TRANSITIONS,
  GENDERS,
  GENDER_LABELS,
  GUARDIAN_RELATIONSHIPS,
  GUARDIAN_RELATIONSHIP_LABELS,
  type ApplicationStatus,
  type PermissionKey,
} from '@school/shared';
import {
  admitApplicationSchema,
  applicationSchema,
  enquirySchema,
  type AdmitApplicationInput,
  type ApplicationInput,
  type EnquiryInput,
} from '@school/validation';
import { Button } from '@school/ui/button';
import { Alert, Skeleton } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { applyServerErrors, Field, FormError } from '@/components/form';
import { emptyGuardian } from '@/features/students/guardian-fields';
import { ApplicationStatusBadge, DetailItem, formatAddress, localToday, SectionSelect, useAcademicOptions } from '@/features/students/shared';
import type { ApplicationRow, EnquiryRow } from '@/features/students/types';

/** Permission the API requires for each decision (mirrors AdmissionsService.DECISION_PERMISSION). */
const DECISION_PERMISSION: Partial<Record<ApplicationStatus, PermissionKey>> = {
  UNDER_REVIEW: 'admissions:edit',
  WAITLISTED: 'admissions:approve',
  APPROVED: 'admissions:approve',
  REJECTED: 'admissions:reject',
  WITHDRAWN: 'admissions:edit',
};
const DECISION_ACTION_LABEL: Partial<Record<ApplicationStatus, string>> = {
  UNDER_REVIEW: 'Start review',
  APPROVED: 'Approve',
  WAITLISTED: 'Move to waiting list',
  REJECTED: 'Reject',
  WITHDRAWN: 'Mark withdrawn',
};

/** Campuses where the user holds a permission; used to pick the campus for new records. */
export function useCampusesWith(permission: PermissionKey) {
  const { campuses, permissionsByCampus, campusId } = useSession();
  const allowed = useMemo(() => campuses.filter((c) => (permissionsByCampus[c.id] ?? []).includes(permission)), [campuses, permissionsByCampus, permission]);
  const preferred = allowed.find((c) => c.id === campusId)?.id ?? allowed[0]?.id ?? '';
  return { allowed, preferred };
}

export function useCanAt() {
  const { permissionsByCampus } = useSession();
  return (campusId: string, permission: PermissionKey) => (permissionsByCampus[campusId] ?? []).includes(permission);
}

function splitName(name: string) {
  const parts = name.trim().split(/\s+/);
  return { first: parts.slice(0, -1).join(' ') || parts[0] || '', last: parts.length > 1 ? parts[parts.length - 1]! : '' };
}

function useInvalidateAdmissions() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['admissions'] });
}

// ── Enquiry ──────────────────────────────────────────────────────────────────
type EnquiryForm = z.input<typeof enquirySchema>;

export function EnquiryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { allowed, preferred } = useCampusesWith('admissions:create');
  const options = useAcademicOptions(open);
  const invalidate = useInvalidateAdmissions();
  const [error, setError] = useState<string>();
  const form = useForm<EnquiryForm, unknown, EnquiryInput>({
    resolver: zodResolver(enquirySchema),
    defaultValues: { campusId: preferred, classId: null, studentName: '', guardianName: '', phone: '', email: null, source: null, followUpDate: null, notes: null },
  });
  const { errors, isSubmitting } = form.formState;
  const campusId = form.watch('campusId');
  useEffect(() => {
    if (open) {
      form.reset({ campusId: preferred, classId: null, studentName: '', guardianName: '', phone: '', email: null, source: null, followUpDate: null, notes: null });
      setError(undefined);
    }
  }, [open, preferred, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      await api.post('/admissions/enquiries', values);
      toast.success('Enquiry recorded');
      await invalidate();
      onOpenChange(false);
    } catch (e) {
      if (!applyServerErrors(form, e)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New enquiry</DialogTitle>
          <DialogDescription>Record a walk-in, phone or online enquiry. Set a follow-up date to keep it on the follow-up list.</DialogDescription>
        </DialogHeader>
        <form id="enquiry-form" onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><FormError message={error} /></div>
          <Field label="Campus" error={errors.campusId?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('campusId')}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Class of interest" error={errors.classId?.message}>
            {(p) => (
              <NativeSelect {...p} {...form.register('classId', { setValueAs: (v: string) => v || null })}>
                <option value="">Not decided</option>
                {options.data?.classes
                  .filter((c) => c.campusId === campusId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Student name" error={errors.studentName?.message} required>
            {(p) => <Input {...p} autoFocus {...form.register('studentName')} />}
          </Field>
          <Field label="Guardian name" error={errors.guardianName?.message} required>
            {(p) => <Input {...p} {...form.register('guardianName')} />}
          </Field>
          <Field label="Phone" error={errors.phone?.message} required>
            {(p) => <Input {...p} type="tel" placeholder="+92 300 1234567" {...form.register('phone')} />}
          </Field>
          <Field label="Email" error={errors.email?.message}>
            {(p) => <Input {...p} type="email" {...form.register('email')} />}
          </Field>
          <Field label="Source" error={errors.source?.message} hint="e.g. Walk-in, Website, Referral">
            {(p) => <Input {...p} list="enquiry-sources" {...form.register('source')} />}
          </Field>
          <datalist id="enquiry-sources">
            {['Walk-in', 'Phone call', 'Website', 'Referral', 'Social media', 'Newspaper'].map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <Field label="Follow-up date" error={errors.followUpDate?.message}>
            {(p) => <Input {...p} type="date" min={localToday()} {...form.register('followUpDate', { setValueAs: (v: string) => v || null })} />}
          </Field>
          <Field label="Notes" error={errors.notes?.message} className="sm:col-span-2">
            {(p) => <Textarea {...p} rows={3} {...form.register('notes')} />}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="enquiry-form" loading={isSubmitting}>
            Save enquiry
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Application ──────────────────────────────────────────────────────────────
type ApplicationForm = z.input<typeof applicationSchema>;

function applicationDefaults(campusId: string, yearId: string, enquiry: EnquiryRow | null): ApplicationForm {
  const student = splitName(enquiry?.studentName ?? '');
  const guardian = splitName(enquiry?.guardianName ?? '');
  return {
    campusId: enquiry?.campusId ?? campusId,
    academicYearId: yearId,
    classId: enquiry?.classId ?? '',
    enquiryId: enquiry?.id ?? null,
    firstName: student.first,
    lastName: student.last,
    gender: 'MALE',
    dateOfBirth: '',
    admissionCategoryId: null,
    previousSchool: null,
    address: { line1: null, line2: null, city: null, state: null, postalCode: null, country: null },
    guardian: { ...emptyGuardian, firstName: guardian.first, lastName: guardian.last, phone: enquiry?.phone ?? '', email: enquiry?.email ?? null, relationship: 'FATHER' },
    notes: null,
  };
}

export function ApplicationDialog({
  open,
  onOpenChange,
  enquiry,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  enquiry?: EnquiryRow | null;
  onCreated?: (id: string) => void;
}) {
  const { allowed, preferred } = useCampusesWith('admissions:create');
  const options = useAcademicOptions(open);
  const invalidate = useInvalidateAdmissions();
  const [error, setError] = useState<string>();
  const years = options.data?.academicYears ?? [];
  const defaultYear = years.find((y) => y.isCurrent)?.id ?? years[0]?.id ?? '';
  const form = useForm<ApplicationForm, unknown, ApplicationInput>({
    resolver: zodResolver(applicationSchema),
    defaultValues: applicationDefaults(preferred, defaultYear, enquiry ?? null),
  });
  const { errors, isSubmitting } = form.formState;
  const campusId = form.watch('campusId');
  useEffect(() => {
    if (open) {
      form.reset(applicationDefaults(preferred, defaultYear, enquiry ?? null));
      setError(undefined);
    }
  }, [open, preferred, defaultYear, enquiry, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      const created = await api.post<{ id: string; applicationNumber: string }>('/admissions/applications', values);
      toast.success('Application submitted', { description: created.applicationNumber });
      await invalidate();
      onOpenChange(false);
      onCreated?.(created.id);
    } catch (e) {
      if (!applyServerErrors(form, e)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New application</DialogTitle>
          <DialogDescription>
            {enquiry ? `Converting the enquiry for ${enquiry.studentName}. ` : ''}The application number is generated automatically.
          </DialogDescription>
        </DialogHeader>
        <form id="application-form" onSubmit={onSubmit} noValidate className="space-y-5">
          <FormError message={error} />
          <section className="grid gap-4 sm:grid-cols-3">
            <Field label="Campus" error={errors.campusId?.message} required>
              {(p) => (
                <NativeSelect {...p} disabled={!!enquiry} {...form.register('campusId')}>
                  {allowed.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Academic year" error={errors.academicYearId?.message} required>
              {(p) => (
                <NativeSelect {...p} {...form.register('academicYearId')}>
                  {years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                      {y.isCurrent ? ' (current)' : ''}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Class applied for" error={errors.classId?.message} required>
              {(p) => (
                <NativeSelect {...p} {...form.register('classId')}>
                  <option value="">Choose a class</option>
                  {options.data?.classes
                    .filter((c) => c.campusId === campusId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </NativeSelect>
              )}
            </Field>
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Applicant</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="First name" error={errors.firstName?.message} required>
                {(p) => <Input {...p} {...form.register('firstName')} />}
              </Field>
              <Field label="Last name" error={errors.lastName?.message} required>
                {(p) => <Input {...p} {...form.register('lastName')} />}
              </Field>
              <Field label="Gender" error={errors.gender?.message} required>
                {(p) => (
                  <NativeSelect {...p} {...form.register('gender')}>
                    {GENDERS.map((g) => (
                      <option key={g} value={g}>
                        {GENDER_LABELS[g]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              <Field label="Date of birth" error={errors.dateOfBirth?.message} required>
                {(p) => <Input {...p} type="date" max={localToday()} {...form.register('dateOfBirth')} />}
              </Field>
              <Field label="Previous school" error={errors.previousSchool?.message}>
                {(p) => <Input {...p} {...form.register('previousSchool.name')} />}
              </Field>
              <Field label="Last class attended">{(p) => <Input {...p} {...form.register('previousSchool.lastClass')} />}</Field>
              <Field label="Address" error={errors.address?.line1?.message} className="sm:col-span-2">
                {(p) => <Input {...p} placeholder="House, street, area" {...form.register('address.line1')} />}
              </Field>
              <Field label="City" error={errors.address?.city?.message}>
                {(p) => <Input {...p} {...form.register('address.city')} />}
              </Field>
            </div>
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Guardian</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Relationship" error={errors.guardian?.relationship?.message} required>
                {(p) => (
                  <NativeSelect {...p} {...form.register('guardian.relationship')}>
                    {GUARDIAN_RELATIONSHIPS.map((r) => (
                      <option key={r} value={r}>
                        {GUARDIAN_RELATIONSHIP_LABELS[r]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              <Field label="First name" error={errors.guardian?.firstName?.message} required>
                {(p) => <Input {...p} {...form.register('guardian.firstName')} />}
              </Field>
              <Field label="Last name" error={errors.guardian?.lastName?.message} required>
                {(p) => <Input {...p} {...form.register('guardian.lastName')} />}
              </Field>
              <Field label="Phone" error={errors.guardian?.phone?.message} required>
                {(p) => <Input {...p} type="tel" {...form.register('guardian.phone')} />}
              </Field>
              <Field label="Email" error={errors.guardian?.email?.message}>
                {(p) => <Input {...p} type="email" {...form.register('guardian.email')} />}
              </Field>
              <Field label="Occupation" error={errors.guardian?.occupation?.message}>
                {(p) => <Input {...p} {...form.register('guardian.occupation')} />}
              </Field>
            </div>
          </section>
          <Field label="Notes" error={errors.notes?.message}>
            {(p) => <Textarea {...p} rows={2} {...form.register('notes')} />}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="application-form" loading={isSubmitting}>
            Submit application
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Admit ────────────────────────────────────────────────────────────────────
type AdmitForm = z.input<typeof admitApplicationSchema>;

function AdmitDialog({ application, open, onOpenChange }: { application: ApplicationRow; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const options = useAcademicOptions(open);
  const [error, setError] = useState<string>();
  const form = useForm<AdmitForm, unknown, AdmitApplicationInput>({
    resolver: zodResolver(admitApplicationSchema),
    defaultValues: { sectionId: '', admissionDate: localToday(), rollNumber: null },
  });
  const { errors, isSubmitting } = form.formState;
  const sections = useMemo(
    () =>
      options.data
        ? { ...options.data, sections: options.data.sections.filter((s) => s.classId === application.classId && s.campusId === application.campusId) }
        : undefined,
    [options.data, application.classId, application.campusId],
  );
  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      const student = await api.post<{ id: string; admissionNumber: string }>(`/admissions/applications/${application.id}/admit`, values);
      toast.success('Student admitted', { description: `Admission number ${student.admissionNumber}` });
      await queryClient.invalidateQueries({ queryKey: ['admissions'] });
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      await queryClient.invalidateQueries({ queryKey: ['academics', 'options'] });
      onOpenChange(false);
      router.push(`/students/${student.id}`);
    } catch (e) {
      if (!applyServerErrors(form, e)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Admit {application.firstName}</DialogTitle>
          <DialogDescription>
            Creates the student record and guardian in {application.schoolClass.name}, {application.academicYear.name}.
          </DialogDescription>
        </DialogHeader>
        <form id="admit-form" onSubmit={onSubmit} noValidate className="space-y-4">
          <FormError message={error} />
          <Field label="Section" error={errors.sectionId?.message} required>
            {(p) => (
              <SectionSelect
                {...p}
                options={sections}
                value={form.watch('sectionId')}
                onChange={(v) => form.setValue('sectionId', v, { shouldValidate: form.formState.isSubmitted })}
                showCapacity
              />
            )}
          </Field>
          {sections && sections.sections.length === 0 && <Alert variant="destructive">This class has no sections at the campus yet.</Alert>}
          <Field label="Admission date" error={errors.admissionDate?.message} required>
            {(p) => <Input {...p} type="date" {...form.register('admissionDate')} />}
          </Field>
          <Field label="Roll number" error={errors.rollNumber?.message} hint="Leave empty for the next free number">
            {(p) => <Input {...p} type="number" min={1} {...form.register('rollNumber', { setValueAs: (v: string) => (v === '' ? null : Number(v)) })} />}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="admit-form" loading={isSubmitting}>
            Admit student
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Application detail ───────────────────────────────────────────────────────
export function ApplicationDetailDialog({ id, onOpenChange }: { id: string | null; onOpenChange: (open: boolean) => void }) {
  const canAt = useCanAt();
  const invalidate = useInvalidateAdmissions();
  const [decision, setDecision] = useState<ApplicationStatus | null>(null);
  const [reason, setReason] = useState('');
  const [admitOpen, setAdmitOpen] = useState(false);
  const query = useQuery({
    queryKey: ['admissions', 'application', id],
    queryFn: () => api.get<ApplicationRow & { enquiry: { id: string; studentName: string; source: string | null } | null }>(`/admissions/applications/${id}`),
    enabled: !!id,
  });
  useEffect(() => {
    setDecision(null);
    setReason('');
  }, [id]);
  const decide = useMutation({
    mutationFn: (status: ApplicationStatus) => api.post(`/admissions/applications/${id}/decision`, { status, reason: reason.trim() || null }),
    onSuccess: async (_, status) => {
      toast.success(`Application ${APPLICATION_STATUS_LABELS[status].toLowerCase()}`);
      setDecision(null);
      setReason('');
      await invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const app = query.data;
  const actions = app
    ? APPLICATION_TRANSITIONS[app.status].filter((s) => s !== 'ADMITTED' && DECISION_PERMISSION[s] && canAt(app.campusId, DECISION_PERMISSION[s]))
    : [];
  const canAdmit = app?.status === 'APPROVED' && canAt(app.campusId, 'students:create');

  return (
    <Dialog open={id !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        {query.isLoading && <Skeleton className="h-80" />}
        {query.error && <Alert variant="destructive">{query.error.message}</Alert>}
        {app && (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-3">
                {app.firstName} {app.lastName} <ApplicationStatusBadge status={app.status} />
              </DialogTitle>
              <DialogDescription>
                {app.applicationNumber} · {app.schoolClass.name} · {app.academicYear.name} · {app.campus.name} · submitted {formatRelative(app.createdAt)}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-3">
              <DetailItem label="Gender">{GENDER_LABELS[app.gender]}</DetailItem>
              <DetailItem label="Date of birth">{formatDate(app.dateOfBirth)}</DetailItem>
              <DetailItem label="Admission category">{app.admissionCategory?.label ?? '—'}</DetailItem>
              <DetailItem label="Previous school">
                {app.previousSchool?.name ? `${app.previousSchool.name}${app.previousSchool.lastClass ? ` (${app.previousSchool.lastClass})` : ''}` : '—'}
              </DetailItem>
              <DetailItem label="Address">{formatAddress(app.address) || '—'}</DetailItem>
              <DetailItem label="Enquiry">{app.enquiry ? `${app.enquiry.studentName}${app.enquiry.source ? ` · ${app.enquiry.source}` : ''}` : '—'}</DetailItem>
              <DetailItem label="Guardian">
                {app.guardian.firstName} {app.guardian.lastName} ({GUARDIAN_RELATIONSHIP_LABELS[app.guardian.relationship]})
              </DetailItem>
              <DetailItem label="Guardian phone">
                <a href={`tel:${app.guardian.phone}`} className="text-primary hover:underline">
                  {app.guardian.phone}
                </a>
              </DetailItem>
              <DetailItem label="Guardian email">{app.guardian.email || '—'}</DetailItem>
            </div>
            {app.notes && (
              <div className="rounded-lg bg-muted/50 p-3 text-sm">
                <p className="mb-1 text-xs font-medium text-muted-foreground">Notes</p>
                {app.notes}
              </div>
            )}
            {app.reviewedBy && (
              <p className="text-sm text-muted-foreground">
                Last decision by {app.reviewedBy.firstName} {app.reviewedBy.lastName}
                {app.reviewedAt ? ` ${formatRelative(app.reviewedAt)}` : ''}
                {app.decisionReason ? ` — “${app.decisionReason}”` : ''}
              </p>
            )}
            {app.student && (
              <Alert>
                Admitted as{' '}
                <a href={`/students/${app.student.id}`} className="font-medium text-primary hover:underline">
                  {app.student.admissionNumber}
                </a>
                .
              </Alert>
            )}

            {decision && (
              <div className="space-y-2 rounded-lg border p-3">
                <Label htmlFor="decision-reason">
                  {DECISION_ACTION_LABEL[decision]} — reason{decision === 'REJECTED' ? '' : ' (optional)'}
                </Label>
                <Textarea id="decision-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setDecision(null)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant={decision === 'REJECTED' ? 'destructive' : 'default'}
                    loading={decide.isPending}
                    disabled={decision === 'REJECTED' && reason.trim().length === 0}
                    onClick={() => decide.mutate(decision)}
                  >
                    Confirm
                  </Button>
                </div>
              </div>
            )}

            {(actions.length > 0 || canAdmit) && !decision && (
              <DialogFooter className="flex-wrap gap-2">
                {actions.map((s) => (
                  <Button key={s} variant={s === 'REJECTED' ? 'destructive' : s === 'APPROVED' ? 'default' : 'outline'} onClick={() => setDecision(s)}>
                    {DECISION_ACTION_LABEL[s]}
                  </Button>
                ))}
                {canAdmit && <Button onClick={() => setAdmitOpen(true)}>Admit student</Button>}
              </DialogFooter>
            )}
            {canAdmit && <AdmitDialog application={app} open={admitOpen} onOpenChange={setAdmitOpen} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
