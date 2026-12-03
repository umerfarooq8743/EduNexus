'use client';

import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import { GUARDIAN_RELATIONSHIPS, GUARDIAN_RELATIONSHIP_LABELS } from '@school/shared';
import { Input, NativeSelect } from '@school/ui/form-controls';
import { Field } from '@/components/form';

interface GuardianErrors {
  relationship?: { message?: string };
  guardian?: {
    firstName?: { message?: string };
    lastName?: { message?: string };
    phone?: { message?: string };
    alternatePhone?: { message?: string };
    email?: { message?: string };
    occupation?: { message?: string };
    nationalId?: { message?: string };
  };
}

/**
 * Guardian contact fields bound to `${prefix}.guardian.*` and `${prefix}.relationship`.
 * Used by student registration and by the "add guardian" dialog.
 */
export function GuardianFields({
  prefix,
  register,
  errors,
  compact,
}: {
  prefix: string;
  // The parent form's shape varies; fields are addressed by path.
  register: UseFormRegister<Record<string, unknown>>;
  errors?: FieldErrors | GuardianErrors;
  compact?: boolean;
}) {
  const e = (errors ?? {}) as GuardianErrors;
  const p = prefix ? `${prefix}.` : '';
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Relationship" error={e.relationship?.message} required>
        {(f) => (
          <NativeSelect {...f} {...register(`${p}relationship`)}>
            {GUARDIAN_RELATIONSHIPS.map((r) => (
              <option key={r} value={r}>
                {GUARDIAN_RELATIONSHIP_LABELS[r]}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <Field label="First name" error={e.guardian?.firstName?.message} required>
        {(f) => <Input {...f} autoComplete="off" {...register(`${p}guardian.firstName`)} />}
      </Field>
      <Field label="Last name" error={e.guardian?.lastName?.message} required>
        {(f) => <Input {...f} autoComplete="off" {...register(`${p}guardian.lastName`)} />}
      </Field>
      <Field label="Phone" error={e.guardian?.phone?.message} required>
        {(f) => <Input {...f} type="tel" placeholder="+92 300 1234567" {...register(`${p}guardian.phone`)} />}
      </Field>
      <Field label="Email" error={e.guardian?.email?.message}>
        {(f) => <Input {...f} type="email" {...register(`${p}guardian.email`)} />}
      </Field>
      {!compact && (
        <>
          <Field label="Alternate phone" error={e.guardian?.alternatePhone?.message}>
            {(f) => <Input {...f} type="tel" {...register(`${p}guardian.alternatePhone`)} />}
          </Field>
          <Field label="Occupation" error={e.guardian?.occupation?.message}>
            {(f) => <Input {...f} {...register(`${p}guardian.occupation`)} />}
          </Field>
          <Field label="National ID" error={e.guardian?.nationalId?.message}>
            {(f) => <Input {...f} {...register(`${p}guardian.nationalId`)} />}
          </Field>
        </>
      )}
    </div>
  );
}

export const emptyGuardian = {
  firstName: '',
  lastName: '',
  phone: '',
  alternatePhone: null,
  email: null,
  nationalId: null,
  occupation: null,
  address: { line1: null, line2: null, city: null, state: null, postalCode: null, country: null },
};
