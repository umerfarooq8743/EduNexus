'use client';

import { useState } from 'react';
import { useForm, type FieldValues, type UseFormRegister, type UseFormSetError } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { GENDERS, GENDER_LABELS } from '@school/shared';
import {
  addStudentGuardianSchema,
  setStudentStatusSchema,
  studentMedicalSchema,
  transferStudentSchema,
  updateStudentSchema,
  withdrawStudentSchema,
  type AddStudentGuardianInput,
  type SetStudentStatusInput,
  type StudentMedicalInput,
  type TransferStudentInput,
  type UpdateStudentInput,
  type WithdrawStudentInput,
} from '@school/validation';
import { Button } from '@school/ui/button';
import { Checkbox, Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api } from '@/lib/api';
import { applyServerErrors, Field, FormError } from '@/components/form';
import { emptyGuardian, GuardianFields } from './guardian-fields';
import { localToday, SectionSelect, useAcademicOptions } from './shared';
import type { StudentMedical, StudentProfile } from './types';

interface DialogProps {
  student: StudentProfile;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function useRefresh(id: string) {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ['student', id] });
    await queryClient.invalidateQueries({ queryKey: ['students'] });
    await queryClient.invalidateQueries({ queryKey: ['academics', 'options'] });
  };
}

/** Shared submit wrapper: server field errors map onto the form, others show as a banner. */
function useSubmit<TFields extends FieldValues, TOut>(
  form: { setError: UseFormSetError<TFields> },
  action: (values: TOut) => Promise<unknown>,
  onDone: () => void,
  success: string,
) {
  const [error, setError] = useState<string>();
  const submit = async (values: TOut) => {
    setError(undefined);
    try {
      await action(values);
      toast.success(success);
      onDone();
    } catch (e) {
      if (!applyServerErrors(form, e)) setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  };
  return { error, submit };
}

export function EditStudentDialog({ student, open, onOpenChange }: DialogProps) {
  const refresh = useRefresh(student.id);
  const form = useForm<z.input<typeof updateStudentSchema>, unknown, UpdateStudentInput>({
    resolver: zodResolver(updateStudentSchema),
    values: {
      firstName: student.firstName,
      lastName: student.lastName,
      gender: student.gender,
      dateOfBirth: student.dateOfBirth,
      nationalId: student.nationalId,
      nationality: student.nationality,
      religion: student.religion,
      email: student.email,
      phone: student.phone,
      address: { line1: null, line2: null, city: null, state: null, postalCode: null, country: null, ...student.address },
    },
  });
  const { error, submit } = useSubmit(
    form,
    (v: UpdateStudentInput) => api.patch(`/students/${student.id}`, v),
    () => {
      void refresh();
      onOpenChange(false);
    },
    'Profile updated',
  );
  const { errors, isSubmitting } = form.formState;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Changes are recorded in the student&apos;s timeline.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-4">
          <FormError message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" error={errors.firstName?.message} required>
              {(p) => <Input {...p} {...form.register('firstName')} />}
            </Field>
            <Field label="Last name" error={errors.lastName?.message} required>
              {(p) => <Input {...p} {...form.register('lastName')} />}
            </Field>
            <Field label="Gender" error={errors.gender?.message}>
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
            <Field label="Date of birth" error={errors.dateOfBirth?.message}>
              {(p) => <Input {...p} type="date" {...form.register('dateOfBirth')} />}
            </Field>
            <Field label="National ID / B-Form" error={errors.nationalId?.message}>
              {(p) => <Input {...p} {...form.register('nationalId')} />}
            </Field>
            <Field label="Nationality" error={errors.nationality?.message}>
              {(p) => <Input {...p} {...form.register('nationality')} />}
            </Field>
            <Field label="Email" error={errors.email?.message}>
              {(p) => <Input {...p} type="email" {...form.register('email')} />}
            </Field>
            <Field label="Phone" error={errors.phone?.message}>
              {(p) => <Input {...p} type="tel" {...form.register('phone')} />}
            </Field>
            <Field label="Address" className="sm:col-span-2">
              {(p) => <Input {...p} {...form.register('address.line1')} />}
            </Field>
            <Field label="City">{(p) => <Input {...p} {...form.register('address.city')} />}</Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TransferDialog({ student, open, onOpenChange }: DialogProps) {
  const refresh = useRefresh(student.id);
  const options = useAcademicOptions(open);
  const form = useForm<z.input<typeof transferStudentSchema>, unknown, TransferStudentInput>({
    resolver: zodResolver(transferStudentSchema),
    defaultValues: { toSectionId: '', effectiveDate: localToday(), reason: '' },
  });
  const { error, submit } = useSubmit(
    form,
    (v: TransferStudentInput) => api.post(`/students/${student.id}/transfer`, v),
    () => {
      void refresh();
      form.reset();
      onOpenChange(false);
    },
    'Student transferred',
  );
  const { errors, isSubmitting } = form.formState;
  const current = student.currentEnrollment;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Transfer student</DialogTitle>
          <DialogDescription>
            Moves the student to another section or campus within {current?.academicYear.name ?? 'the current year'}. The current placement is
            closed and kept in the history.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-4">
          <FormError message={error} />
          <Field label="New section" error={errors.toSectionId?.message} required>
            {(p) => (
              <SectionSelect
                {...p}
                options={options.data && { ...options.data, sections: options.data.sections.filter((s) => s.id !== current?.section.id) }}
                value={form.watch('toSectionId')}
                onChange={(v) => form.setValue('toSectionId', v, { shouldValidate: form.formState.isSubmitted })}
                showCapacity
              />
            )}
          </Field>
          <Field label="Effective date" error={errors.effectiveDate?.message} required>
            {(p) => <Input {...p} type="date" min={current?.startDate} {...form.register('effectiveDate')} />}
          </Field>
          <Field label="Reason" error={errors.reason?.message} required>
            {(p) => <Textarea {...p} rows={3} {...form.register('reason')} />}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Transfer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const LEAVE_OPTIONS = [
  { value: 'WITHDRAWN', label: 'Withdrawn' },
  { value: 'TRANSFERRED_OUT', label: 'Transferred to another school' },
  { value: 'GRADUATED', label: 'Graduated' },
] as const;

export function WithdrawDialog({ student, open, onOpenChange }: DialogProps) {
  const refresh = useRefresh(student.id);
  const form = useForm<z.input<typeof withdrawStudentSchema>, unknown, WithdrawStudentInput>({
    resolver: zodResolver(withdrawStudentSchema),
    defaultValues: { effectiveDate: localToday(), reason: '', status: 'WITHDRAWN' },
  });
  const { error, submit } = useSubmit(
    form,
    (v: WithdrawStudentInput) => api.post(`/students/${student.id}/withdraw`, v),
    () => {
      void refresh();
      onOpenChange(false);
    },
    'Student record closed',
  );
  const { errors, isSubmitting } = form.formState;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Student leaving the school</DialogTitle>
          <DialogDescription>
            Closes the current enrollment. All academic, attendance and financial history is preserved and the profile becomes read-only.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-4">
          <FormError message={error} />
          <Field label="Outcome" error={errors.status?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('status')}>
                {LEAVE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Effective date" error={errors.effectiveDate?.message} required>
            {(p) => <Input {...p} type="date" {...form.register('effectiveDate')} />}
          </Field>
          <Field label="Reason" error={errors.reason?.message} required>
            {(p) => <Textarea {...p} rows={3} {...form.register('reason')} />}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" loading={isSubmitting}>
              Close enrollment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StatusDialog({ student, open, onOpenChange }: DialogProps) {
  const refresh = useRefresh(student.id);
  const form = useForm<z.input<typeof setStudentStatusSchema>, unknown, SetStudentStatusInput>({
    resolver: zodResolver(setStudentStatusSchema),
    defaultValues: { status: student.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE', reason: '' },
  });
  const { error, submit } = useSubmit(
    form,
    (v: SetStudentStatusInput) => api.post(`/students/${student.id}/status`, v),
    () => {
      void refresh();
      onOpenChange(false);
    },
    'Status updated',
  );
  const { errors, isSubmitting } = form.formState;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Change status</DialogTitle>
          <DialogDescription>Suspended and inactive students keep their placement but are flagged across the system.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-4">
          <FormError message={error} />
          <Field label="Status" error={errors.status?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('status')}>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
                <option value="SUSPENDED">Suspended</option>
              </NativeSelect>
            )}
          </Field>
          <Field label="Reason" error={errors.reason?.message} required>
            {(p) => <Textarea {...p} rows={3} {...form.register('reason')} />}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Update status
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddGuardianDialog({ student, open, onOpenChange }: DialogProps) {
  const refresh = useRefresh(student.id);
  const form = useForm<z.input<typeof addStudentGuardianSchema>, unknown, AddStudentGuardianInput>({
    resolver: zodResolver(addStudentGuardianSchema),
    defaultValues: { relationship: 'MOTHER', isPrimary: false, isEmergencyContact: true, canPickUp: true, receivesCommunication: true, guardian: emptyGuardian },
  });
  const { error, submit } = useSubmit(
    form,
    (v: AddStudentGuardianInput) => api.post(`/students/${student.id}/guardians`, v),
    () => {
      void refresh();
      form.reset();
      onOpenChange(false);
    },
    'Guardian added',
  );
  const { errors, isSubmitting } = form.formState;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Add guardian</DialogTitle>
          <DialogDescription>A guardian with the same name and phone is linked instead of duplicated.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-4">
          <FormError message={error} />
          <GuardianFields prefix="" register={form.register as unknown as UseFormRegister<Record<string, unknown>>} errors={errors} />
          <div className="flex items-center gap-2">
            <Checkbox id="g-primary" checked={form.watch('isPrimary') === true} onCheckedChange={(v) => form.setValue('isPrimary', v === true)} />
            <Label htmlFor="g-primary" className="font-normal">
              Make primary contact
            </Label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Add guardian
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MedicalDialog({ student, medical, open, onOpenChange }: DialogProps & { medical: StudentMedical | null | undefined }) {
  const refresh = useRefresh(student.id);
  const form = useForm<z.input<typeof studentMedicalSchema>, unknown, StudentMedicalInput>({
    resolver: zodResolver(studentMedicalSchema),
    values: {
      bloodGroup: (medical?.bloodGroup as StudentMedicalInput['bloodGroup']) ?? null,
      allergies: medical?.allergies ?? null,
      conditions: medical?.conditions ?? null,
      medications: medical?.medications ?? null,
      doctorName: medical?.doctorName ?? null,
      doctorPhone: medical?.doctorPhone ?? null,
      notes: medical?.notes ?? null,
    },
  });
  const { error, submit } = useSubmit(
    form,
    (v: StudentMedicalInput) => api.put(`/students/${student.id}/medical`, v),
    () => {
      void refresh();
      onOpenChange(false);
    },
    'Medical information saved',
  );
  const { errors, isSubmitting } = form.formState;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Medical information</DialogTitle>
          <DialogDescription>Restricted: visible only to roles with medical access. Values are never written to the audit log.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-4">
          <FormError message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Blood group" error={errors.bloodGroup?.message}>
              {(p) => (
                <NativeSelect {...p} {...form.register('bloodGroup', { setValueAs: (v: string) => v || null })}>
                  <option value="">Unknown</option>
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Allergies" error={errors.allergies?.message}>
              {(p) => <Input {...p} {...form.register('allergies')} />}
            </Field>
            <Field label="Medical conditions" error={errors.conditions?.message}>
              {(p) => <Input {...p} {...form.register('conditions')} />}
            </Field>
            <Field label="Medications" error={errors.medications?.message}>
              {(p) => <Input {...p} {...form.register('medications')} />}
            </Field>
            <Field label="Doctor" error={errors.doctorName?.message}>
              {(p) => <Input {...p} {...form.register('doctorName')} />}
            </Field>
            <Field label="Doctor phone" error={errors.doctorPhone?.message}>
              {(p) => <Input {...p} type="tel" {...form.register('doctorPhone')} />}
            </Field>
            <Field label="Notes" error={errors.notes?.message} className="sm:col-span-2">
              {(p) => <Textarea {...p} rows={3} {...form.register('notes')} />}
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
