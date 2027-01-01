'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Eye, EyeOff, GraduationCap } from 'lucide-react';
import { loginSchema, type LoginInput } from '@school/validation';
import { Button } from '@school/ui/button';
import { Input } from '@school/ui/form-controls';
import { api, ApiError, TWO_STEP_SETUP_PATH } from '@/lib/api';
import { Field, FormError } from '@/components/form';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string>();
  const [askCode, setAskCode] = useState(false);
  const form = useForm<z.input<typeof loginSchema>, unknown, LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      const { twoStepSetupRequired } = await api.post<{ twoStepSetupRequired?: boolean }>('/auth/login', values);
      const next = params.get('next');
      if (twoStepSetupRequired) router.replace(TWO_STEP_SETUP_PATH);
      else router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
      router.refresh();
    } catch (e) {
      const code = e instanceof ApiError ? e.issues.find((i) => i.path === 'code') : undefined;
      if (code) {
        // The password was right; this account also needs a code.
        if (askCode) form.setError('code', { message: code.message });
        form.resetField('code', { keepError: true });
        setAskCode(true);
        return;
      }
      setError(e instanceof ApiError ? e.message : 'Unable to sign in. Please try again.');
    }
  });

  const { errors, isSubmitting } = form.formState;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="mb-6 flex size-11 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-violet shadow-lg shadow-primary/25 lg:hidden">
          <GraduationCap className="size-5 text-white" />
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">Welcome back</h2>
        <p className="text-sm text-muted-foreground">Sign in to your school workspace.</p>
      </div>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Email address" error={errors.email?.message} required>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              autoFocus
              placeholder="you@school.edu"
              {...form.register('email')}
            />
          )}
        </Field>
        <Field label="Password" error={errors.password?.message} required>
          {(p) => (
            <div className="relative">
              <Input
                {...p}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="pr-10"
                {...form.register('password')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          )}
        </Field>
        {askCode && (
          <Field label="Sign-in code" error={errors.code?.message} hint="From your authenticator app, or a recovery code." required>
            {(p) => <Input {...p} autoComplete="one-time-code" autoFocus {...form.register('code')} />}
          </Field>
        )}
        <div className="flex justify-end">
          <Link
            href="/forgot-password"
            className="text-sm font-medium text-primary hover:underline"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
          Sign in
        </Button>
      </form>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
