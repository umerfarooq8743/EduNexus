'use client';

import { useEffect, useId, type ReactNode } from 'react';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { Label } from '@school/ui/form-controls';
import { cn } from '@school/ui/lib/utils';
import { ApiError } from '@/lib/api';

export function Field({
  label,
  error,
  hint,
  required,
  className,
  children,
  htmlFor,
}: {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: (props: {
    id: string;
    'aria-invalid'?: boolean;
    'aria-describedby'?: string;
  }) => ReactNode;
  htmlFor?: string;
}) {
  const generated = useId();
  const id = htmlFor ?? generated;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cn('grid gap-1.5', className)}>
      {/* The required marker is drawn with CSS so it never becomes part of the accessible name. */}
      <Label
        htmlFor={id}
        className={cn(required && "after:-ml-1 after:text-destructive after:content-['*']")}
      >
        {label}
      </Label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Map server-side validation issues onto form fields; returns true when any were applied. */
export function applyServerErrors<T extends FieldValues>(
  form: { setError: UseFormSetError<T> },
  error: unknown,
): boolean {
  if (!(error instanceof ApiError) || error.issues.length === 0) return false;
  for (const issue of error.issues) {
    form.setError((issue.path || 'root') as Path<T>, { type: 'server', message: issue.message });
  }
  return true;
}

/** Warn before leaving the page with unsaved changes. */
export function useUnsavedChangesWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
}

export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
    >
      {message}
    </div>
  );
}

/**
 * `setValueAs` for optional numeric inputs. React Hook Form also runs it on
 * default values, so null/undefined must stay null (Number(null) would be 0).
 */
export const numberOrNull = (v: unknown): number | null => (v === '' || v === null || v === undefined ? null : Number(v));
