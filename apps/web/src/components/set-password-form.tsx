'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2 } from 'lucide-react';
import { resetPasswordSchema, type ResetPasswordInput } from '@school/validation';
import { Button } from '@school/ui/button';
import { Input } from '@school/ui/form-controls';
import { api, ApiError } from '@/lib/api';
import { applyServerErrors, Field, FormError } from './form';

/** Shared by password reset and invitation acceptance (same token + new password contract). */
export function SetPasswordForm({ mode }: { mode: 'reset' | 'invite' }) {
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();
  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token, password: '', confirmPassword: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      await api.post(mode === 'reset' ? '/auth/reset-password' : '/auth/accept-invitation', values);
      setDone(true);
      setTimeout(() => router.replace('/login'), 2500);
    } catch (e) {
      if (!applyServerErrors(form, e))
        setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    }
  });

  if (!token) {
    return (
      <div className="space-y-4">
        <h2 className="text-2xl font-semibold tracking-tight">Link is incomplete</h2>
        <p className="text-sm text-muted-foreground">
          Open the link from your email again, or request a new one.
        </p>
        <Button asChild variant="outline">
          <Link href="/forgot-password">Request a new link</Link>
        </Button>
      </div>
    );
  }

  if (done) {
    return (
      <div className="space-y-4 text-center">
        <CheckCircle2 className="mx-auto size-12 text-success" />
        <h2 className="text-2xl font-semibold tracking-tight">
          {mode === 'reset' ? 'Password updated' : 'Account activated'}
        </h2>
        <p className="text-sm text-muted-foreground">Redirecting you to sign in…</p>
      </div>
    );
  }

  const { errors, isSubmitting } = form.formState;
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h2 className="text-2xl font-semibold tracking-tight">
          {mode === 'reset' ? 'Choose a new password' : 'Activate your account'}
        </h2>
        <p className="text-sm text-muted-foreground">
          Use at least 10 characters with a mix of uppercase, lowercase, numbers or symbols.
        </p>
      </div>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error ?? errors.token?.message} />
        <Field label="New password" error={errors.password?.message} required>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              autoFocus
              {...form.register('password')}
            />
          )}
        </Field>
        <Field label="Confirm password" error={errors.confirmPassword?.message} required>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              {...form.register('confirmPassword')}
            />
          )}
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
          {mode === 'reset' ? 'Update password' : 'Activate account'}
        </Button>
      </form>
    </div>
  );
}
