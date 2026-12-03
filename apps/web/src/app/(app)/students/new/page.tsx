'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFieldArray, useForm, type UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { GENDERS, GENDER_LABELS } from '@school/shared';
import { createStudentSchema, type CreateStudentInput } from '@school/validation';
import { Button } from '@school/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect } from '@school/ui/form-controls';
import { api, type Paginated } from '@/lib/api';
import { useSession } from '@/lib/session';
import { applyServerErrors, Field, FormError, useUnsavedChangesWarning } from '@/components/form';
import { PageHeader } from '@/components/page-header';
import { emptyGuardian, GuardianFields } from '@/features/students/guardian-fields';
import { localToday, SectionSelect, useAcademicOptions } from '@/features/students/shared';

type FormIn = z.input<typeof createStudentSchema>;

export default function RegisterStudentPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const options = useAcademicOptions();
  const [error, setError] = useState<string>();
  const categories = useQuery({
    queryKey: ['lookups', 'ADMISSION_CATEGORY'],
    queryFn: () => api.get<Paginated<{ id: string; label: string; isActive: boolean }>>('/master-data/lookups', { type: 'ADMISSION_CATEGORY', pageSize: 100 }),
    enabled: can('master_data:view'),
  });

  const form = useForm<FormIn, unknown, CreateStudentInput>({
    resolver: zodResolver(createStudentSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      gender: 'MALE',
      dateOfBirth: '',
      admissionDate: localToday(),
      sectionId: '',
      rollNumber: null,
      admissionCategoryId: null,
      nationalId: null,
      nationality: 'Pakistani',
      religion: null,
      email: null,
      phone: null,
      address: { line1: null, line2: null, city: null, state: null, postalCode: null, country: null },
      previousSchool: null,
      guardians: [{ relationship: 'FATHER', isPrimary: true, isEmergencyContact: true, canPickUp: true, receivesCommunication: true, guardian: emptyGuardian }],
    },
  });
  const guardians = useFieldArray({ control: form.control, name: 'guardians' });
  const { errors, isDirty, isSubmitting } = form.formState;
  useUnsavedChangesWarning(isDirty && !isSubmitting);
  const reg = form.register as unknown as UseFormRegister<Record<string, unknown>>;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      const created = await api.post<{ id: string; admissionNumber: string; firstName: string; lastName: string }>('/students', values);
      toast.success('Student registered', { description: `${created.firstName} ${created.lastName} · ${created.admissionNumber}` });
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      await queryClient.invalidateQueries({ queryKey: ['academics', 'options'] });
      form.reset(values);
      router.push(`/students/${created.id}`);
    } catch (e) {
      if (!applyServerErrors(form, e)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  const setPrimary = (index: number) => {
    guardians.fields.forEach((_, i) => form.setValue(`guardians.${i}.isPrimary`, i === index, { shouldDirty: true }));
  };

  return (
    <>
      <PageHeader
        title="Register a student"
        description="Direct registration places the student in a section of the current academic year. Use Admissions for the enquiry and application workflow."
        actions={
          <Button variant="ghost" asChild>
            <Link href="/students">
              <ArrowLeft /> Back to students
            </Link>
          </Button>
        }
      />
      <form onSubmit={onSubmit} noValidate className="mx-auto max-w-5xl space-y-6">
        <FormError message={error} />
        <Card>
          <CardHeader>
            <CardTitle>Personal information</CardTitle>
            <CardDescription>As written on the birth certificate.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="First name" error={errors.firstName?.message} required>
              {(p) => <Input {...p} autoFocus {...form.register('firstName')} />}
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
            <Field label="National ID / B-Form" error={errors.nationalId?.message}>
              {(p) => <Input {...p} {...form.register('nationalId')} />}
            </Field>
            <Field label="Nationality" error={errors.nationality?.message}>
              {(p) => <Input {...p} {...form.register('nationality')} />}
            </Field>
            <Field label="Religion" error={errors.religion?.message}>
              {(p) => <Input {...p} {...form.register('religion')} />}
            </Field>
            <Field label="Student email" error={errors.email?.message}>
              {(p) => <Input {...p} type="email" {...form.register('email')} />}
            </Field>
            <Field label="Student phone" error={errors.phone?.message}>
              {(p) => <Input {...p} type="tel" {...form.register('phone')} />}
            </Field>
            <Field label="Address" error={errors.address?.line1?.message} className="sm:col-span-2">
              {(p) => <Input {...p} placeholder="House, street, area" {...form.register('address.line1')} />}
            </Field>
            <Field label="City" error={errors.address?.city?.message}>
              {(p) => <Input {...p} {...form.register('address.city')} />}
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Admission & placement</CardTitle>
            <CardDescription>The admission number is generated automatically. Leave the roll number empty to use the next free number.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Section" error={errors.sectionId?.message} required>
              {(p) => (
                <SectionSelect
                  {...p}
                  options={options.data}
                  value={form.watch('sectionId')}
                  onChange={(v) => form.setValue('sectionId', v, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })}
                  showCapacity
                />
              )}
            </Field>
            <Field label="Admission date" error={errors.admissionDate?.message} required>
              {(p) => <Input {...p} type="date" {...form.register('admissionDate')} />}
            </Field>
            <Field label="Roll number" error={errors.rollNumber?.message} hint="Optional">
              {(p) => <Input {...p} type="number" min={1} {...form.register('rollNumber', { setValueAs: (v: string) => (v === '' ? null : Number(v)) })} />}
            </Field>
            {categories.data && (
              <Field label="Admission category" error={errors.admissionCategoryId?.message}>
                {(p) => (
                  <NativeSelect {...p} {...form.register('admissionCategoryId', { setValueAs: (v: string) => v || null })}>
                    <option value="">Not specified</option>
                    {categories.data.items
                      .filter((c) => c.isActive)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                  </NativeSelect>
                )}
              </Field>
            )}
            <Field label="Previous school" error={errors.previousSchool?.message}>
              {(p) => <Input {...p} placeholder="School name" {...form.register('previousSchool.name')} />}
            </Field>
            <Field label="Last class attended">
              {(p) => <Input {...p} {...form.register('previousSchool.lastClass')} />}
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle>Guardians</CardTitle>
              <CardDescription>At least one guardian. Existing guardians with the same name and phone are linked automatically (siblings).</CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={guardians.fields.length >= 6}
              onClick={() =>
                guardians.append({ relationship: 'MOTHER', isPrimary: false, isEmergencyContact: true, canPickUp: true, receivesCommunication: true, guardian: emptyGuardian })
              }
            >
              <Plus /> Add guardian
            </Button>
          </CardHeader>
          <CardContent className="space-y-6">
            {errors.guardians?.message && <FormError message={errors.guardians.message} />}
            {guardians.fields.map((field, index) => (
              <fieldset key={field.id} className="space-y-4 rounded-lg border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <legend className="text-sm font-medium">Guardian {index + 1}</legend>
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="primary-guardian"
                        className="accent-primary"
                        checked={form.watch(`guardians.${index}.isPrimary`) === true}
                        onChange={() => setPrimary(index)}
                      />
                      Primary contact
                    </label>
                    {guardians.fields.length > 1 && (
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove guardian ${index + 1}`} onClick={() => guardians.remove(index)}>
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </div>
                <GuardianFields prefix={`guardians.${index}`} register={reg} errors={errors.guardians?.[index]} />
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  {(
                    [
                      ['isEmergencyContact', 'Emergency contact'],
                      ['canPickUp', 'Allowed to pick up'],
                      ['receivesCommunication', 'Receives school communication'],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} className="flex items-center gap-2">
                      <Checkbox
                        id={`g${index}-${key}`}
                        checked={form.watch(`guardians.${index}.${key}`) !== false}
                        onCheckedChange={(v) => form.setValue(`guardians.${index}.${key}`, v === true, { shouldDirty: true })}
                      />
                      <Label htmlFor={`g${index}-${key}`} className="font-normal">
                        {label}
                      </Label>
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-2 pb-8">
          <Button type="button" variant="outline" asChild>
            <Link href="/students">Cancel</Link>
          </Button>
          <Button type="submit" loading={isSubmitting}>
            <UserPlus /> Register student
          </Button>
        </div>
      </form>
    </>
  );
}
