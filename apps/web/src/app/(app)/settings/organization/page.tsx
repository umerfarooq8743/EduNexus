'use client';

import { useEffect, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { toast } from 'sonner';
import { WEEKDAYS, WEEKDAY_LABELS, type Weekday } from '@school/shared';
import {
  updateOrganizationSchema,
  updateSchoolSettingsSchema,
  type UpdateOrganizationInput,
  type UpdateSchoolSettingsInput,
} from '@school/validation';
import { Button } from '@school/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@school/ui/display';
import { Input, Label, NativeSelect, Switch } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { applyServerErrors, Field, FormError, useUnsavedChangesWarning } from '@/components/form';
import { PageHeader } from '@/components/page-header';
import { TwoStepPolicyCard } from '@/features/account/two-step-policy';

interface Organization {
  name: string;
  legalName: string | null;
  registrationNumber: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  timezone: string;
  currency: string;
  locale: string;
  address: Record<string, string | null>;
}
type Settings = Required<UpdateSchoolSettingsInput>;

function ProfileForm({ org, readOnly }: { org: Organization; readOnly: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const form = useForm<UpdateOrganizationInput>({
    resolver: zodResolver(updateOrganizationSchema) as unknown as Resolver<UpdateOrganizationInput>,
    values: {
      name: org.name,
      legalName: org.legalName,
      registrationNumber: org.registrationNumber,
      email: org.email,
      phone: org.phone,
      website: org.website,
      timezone: org.timezone,
      currency: org.currency,
      locale: org.locale,
      address: {
        line1: org.address['line1'] ?? null,
        line2: org.address['line2'] ?? null,
        city: org.address['city'] ?? null,
        state: org.address['state'] ?? null,
        postalCode: org.address['postalCode'] ?? null,
        country: org.address['country'] ?? null,
      },
    },
  });
  useUnsavedChangesWarning(form.formState.isDirty);
  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      await api.patch('/organization', values);
      toast.success('Organization profile saved');
      await queryClient.invalidateQueries({ queryKey: ['organization'] });
    } catch (e) {
      if (!applyServerErrors(form, e))
        setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });
  const { errors } = form.formState;
  const text = (
    name: Parameters<typeof form.register>[0],
    label: string,
    opts: { required?: boolean; type?: string; span?: boolean } = {},
  ) => (
    <Field
      label={label}
      required={opts.required}
      className={cn(opts.span && 'sm:col-span-2')}
      error={
        (
          name
            .split('.')
            .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], errors) as
            { message?: string } | undefined
        )?.message
      }
    >
      {(p) => (
        <Input {...p} type={opts.type ?? 'text'} disabled={readOnly} {...form.register(name)} />
      )}
    </Field>
  );
  return (
    <Card>
      <form onSubmit={onSubmit} noValidate>
        <CardHeader>
          <CardTitle>Organization profile</CardTitle>
          <CardDescription>Shown on documents, report cards and receipts.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormError message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            {text('name', 'Display name', { required: true })}
            {text('legalName', 'Legal name')}
            {text('registrationNumber', 'Registration number')}
            {text('website', 'Website', { type: 'url' })}
            {text('email', 'Email', { type: 'email' })}
            {text('phone', 'Phone', { type: 'tel' })}
            {text('address.line1', 'Address', { span: true })}
            {text('address.city', 'City')}
            {text('address.country', 'Country')}
            {text('timezone', 'Time zone', { required: true })}
            {text('currency', 'Currency (ISO code)', { required: true })}
          </div>
        </CardContent>
        {!readOnly && (
          <CardFooter className="justify-end">
            <Button
              type="submit"
              loading={form.formState.isSubmitting}
              disabled={!form.formState.isDirty}
            >
              <Save /> Save profile
            </Button>
          </CardFooter>
        )}
      </form>
    </Card>
  );
}

function SettingsForm({ settings, readOnly }: { settings: Settings; readOnly: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const form = useForm<Settings>({
    resolver: zodResolver(updateSchoolSettingsSchema) as unknown as Resolver<Settings>,
    values: settings,
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      await api.patch('/organization/settings', values);
      toast.success('School settings saved');
      await queryClient.invalidateQueries({ queryKey: ['organization', 'settings'] });
    } catch (e) {
      if (!applyServerErrors(form, e))
        setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });
  const days = form.watch('workingDays') ?? [];
  const { errors } = form.formState;
  return (
    <Card>
      <form onSubmit={onSubmit} noValidate>
        <CardHeader>
          <CardTitle>School settings</CardTitle>
          <CardDescription>Defaults used by attendance, admissions and HR.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <FormError message={error} />
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Working days</legend>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((d) => {
                const on = days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={readOnly}
                    aria-pressed={on}
                    onClick={() =>
                      form.setValue(
                        'workingDays',
                        on ? days.filter((x: Weekday) => x !== d) : [...days, d],
                        { shouldDirty: true },
                      )
                    }
                    className={cn(
                      'h-8 rounded-md border px-3 text-sm font-medium transition disabled:opacity-60',
                      on
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'bg-card hover:bg-accent',
                    )}
                  >
                    {WEEKDAY_LABELS[d].slice(0, 3)}
                  </button>
                );
              })}
            </div>
            {errors.workingDays && (
              <p className="mt-1 text-xs text-destructive">{errors.workingDays.message}</p>
            )}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date format">
              {(p) => (
                <NativeSelect {...p} disabled={readOnly} {...form.register('dateFormat')}>
                  <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                  <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                </NativeSelect>
              )}
            </Field>
            <Field
              label="Low attendance threshold (%)"
              error={errors.lowAttendanceThreshold?.message}
              hint="Students below this are flagged."
            >
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={0}
                  max={100}
                  disabled={readOnly}
                  {...form.register('lowAttendanceThreshold', { valueAsNumber: true })}
                />
              )}
            </Field>
            <Field
              label="Late arrival grace (minutes)"
              error={errors.lateArrivalGraceMinutes?.message}
            >
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={0}
                  max={120}
                  disabled={readOnly}
                  {...form.register('lateArrivalGraceMinutes', { valueAsNumber: true })}
                />
              )}
            </Field>
            <Field label="Admission number prefix" error={errors.admissionNumberPrefix?.message}>
              {(p) => (
                <Input {...p} disabled={readOnly} {...form.register('admissionNumberPrefix')} />
              )}
            </Field>
            <Field label="Employee number prefix" error={errors.employeeNumberPrefix?.message}>
              {(p) => (
                <Input {...p} disabled={readOnly} {...form.register('employeeNumberPrefix')} />
              )}
            </Field>
          </div>
          <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
            <div className="space-y-0.5">
              <Label htmlFor="ai">AI-generated insight summaries</Label>
              <p className="text-xs text-muted-foreground">
                Allows plain-language summaries of verified analytics. Analytics themselves always
                run on your own data; summaries are optional.
              </p>
            </div>
            <Switch
              id="ai"
              disabled={readOnly}
              checked={!!form.watch('aiInsightsEnabled')}
              onCheckedChange={(v) => form.setValue('aiInsightsEnabled', v, { shouldDirty: true })}
            />
          </div>
        </CardContent>
        {!readOnly && (
          <CardFooter className="justify-end">
            <Button
              type="submit"
              loading={form.formState.isSubmitting}
              disabled={!form.formState.isDirty}
            >
              <Save /> Save settings
            </Button>
          </CardFooter>
        )}
      </form>
    </Card>
  );
}

export default function OrganizationSettingsPage() {
  const { canAny } = useSession();
  const org = useQuery({
    queryKey: ['organization'],
    queryFn: () => api.get<Organization>('/organization'),
  });
  const settings = useQuery({
    queryKey: ['organization', 'settings'],
    queryFn: () => api.get<Settings>('/organization/settings'),
    enabled: canAny('master_data:view'),
  });
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <>
      <PageHeader
        title="Organization settings"
        description="Profile and organization-wide defaults. Changes are recorded in the audit log."
      />
      <div className="grid gap-6 xl:grid-cols-2">
        {org.data && mounted ? (
          <ProfileForm org={org.data} readOnly={!canAny('organization:edit')} />
        ) : (
          <Skeleton className="h-[520px] rounded-xl" />
        )}
        {canAny('master_data:view') &&
          (settings.data && mounted ? (
            <SettingsForm settings={settings.data} readOnly={!canAny('organization:configure')} />
          ) : (
            <Skeleton className="h-[520px] rounded-xl" />
          ))}
        {mounted && canAny('organization:configure') && <TwoStepPolicyCard />}
      </div>
    </>
  );
}
