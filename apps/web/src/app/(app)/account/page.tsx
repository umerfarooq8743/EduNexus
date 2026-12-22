'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Laptop, LogOut, Save } from 'lucide-react';
import { toast } from 'sonner';
import {
  changePasswordSchema,
  updateProfileSchema,
  type ChangePasswordInput,
  type UpdateProfileInput,
} from '@school/validation';
import { Button } from '@school/ui/button';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@school/ui/display';
import { Input } from '@school/ui/form-controls';
import { api } from '@/lib/api';
import { formatDateTime, formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { applyServerErrors, Field, FormError } from '@/components/form';
import { PageHeader } from '@/components/page-header';
import { TwoStepCard } from '@/features/account/two-step';

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

function describeAgent(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
}

export default function AccountPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, roles } = useSession();
  const [profileError, setProfileError] = useState<string>();
  const [pwError, setPwError] = useState<string>();

  const profile = useForm<z.input<typeof updateProfileSchema>, unknown, UpdateProfileInput>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues: { firstName: user.firstName, lastName: user.lastName, phone: user.phone },
  });
  const password = useForm<z.input<typeof changePasswordSchema>, unknown, ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });
  const sessions = useQuery({
    queryKey: ['account', 'sessions'],
    queryFn: () => api.get<SessionRow[]>('/auth/sessions'),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/auth/sessions/${id}`),
    onSuccess: async () => {
      toast.success('Device signed out');
      await queryClient.invalidateQueries({ queryKey: ['account', 'sessions'] });
    },
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.post<{ revoked: number }>('/auth/sessions/revoke-others'),
    onSuccess: async (r) => {
      toast.success(`Signed out of ${r.revoked} other device(s)`);
      await queryClient.invalidateQueries({ queryKey: ['account', 'sessions'] });
    },
  });

  const saveProfile = profile.handleSubmit(async (values) => {
    setProfileError(undefined);
    try {
      await api.patch('/auth/me', values);
      toast.success('Profile updated');
      router.refresh();
    } catch (e) {
      if (!applyServerErrors(profile, e))
        setProfileError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });
  const savePassword = password.handleSubmit(async (values) => {
    setPwError(undefined);
    try {
      await api.post('/auth/change-password', values);
      toast.success('Password changed', {
        description: 'Your other devices have been signed out.',
      });
      password.reset();
      await queryClient.invalidateQueries({ queryKey: ['account', 'sessions'] });
    } catch (e) {
      if (!applyServerErrors(password, e))
        setPwError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  return (
    <>
      <PageHeader title="My account" description="Your profile, password and signed-in devices." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <form onSubmit={saveProfile} noValidate>
            <CardHeader>
              <CardTitle>Profile</CardTitle>
              <CardDescription>{user.email}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <FormError message={profileError} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="First name"
                  error={profile.formState.errors.firstName?.message}
                  required
                >
                  {(p) => <Input {...p} {...profile.register('firstName')} />}
                </Field>
                <Field
                  label="Last name"
                  error={profile.formState.errors.lastName?.message}
                  required
                >
                  {(p) => <Input {...p} {...profile.register('lastName')} />}
                </Field>
                <Field
                  label="Phone"
                  error={profile.formState.errors.phone?.message}
                  className="sm:col-span-2"
                >
                  {(p) => <Input {...p} type="tel" {...profile.register('phone')} />}
                </Field>
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">Your roles</p>
                <div className="flex flex-wrap gap-1.5">
                  {roles.length ? (
                    roles.map((r) => (
                      <Badge key={r.assignmentId} variant="secondary">
                        {r.roleName} · {r.campusName ?? 'All campuses'}
                        {r.expiresAt ? ` · until ${formatDateTime(r.expiresAt)}` : ''}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      {user.isPlatformAdmin ? 'Platform administrator' : 'No roles assigned'}
                    </span>
                  )}
                </div>
              </div>
            </CardContent>
            <CardFooter className="justify-end">
              <Button
                type="submit"
                loading={profile.formState.isSubmitting}
                disabled={!profile.formState.isDirty}
              >
                <Save /> Save profile
              </Button>
            </CardFooter>
          </form>
        </Card>

        <Card>
          <form onSubmit={savePassword} noValidate>
            <CardHeader>
              <CardTitle>Change password</CardTitle>
              <CardDescription>
                At least 10 characters using three of: lowercase, uppercase, numbers, symbols.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <FormError message={pwError} />
              <Field
                label="Current password"
                error={password.formState.errors.currentPassword?.message}
                required
              >
                {(p) => (
                  <Input
                    {...p}
                    type="password"
                    autoComplete="current-password"
                    {...password.register('currentPassword')}
                  />
                )}
              </Field>
              <Field
                label="New password"
                error={password.formState.errors.newPassword?.message}
                required
              >
                {(p) => (
                  <Input
                    {...p}
                    type="password"
                    autoComplete="new-password"
                    {...password.register('newPassword')}
                  />
                )}
              </Field>
              <Field
                label="Confirm new password"
                error={password.formState.errors.confirmPassword?.message}
                required
              >
                {(p) => (
                  <Input
                    {...p}
                    type="password"
                    autoComplete="new-password"
                    {...password.register('confirmPassword')}
                  />
                )}
              </Field>
            </CardContent>
            <CardFooter className="justify-end">
              <Button type="submit" loading={password.formState.isSubmitting}>
                <KeyRound /> Update password
              </Button>
            </CardFooter>
          </form>
        </Card>

        <TwoStepCard />

        <Card className="xl:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>Signed-in devices</CardTitle>
              <CardDescription>Sign out of any device you don&apos;t recognise.</CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              loading={revokeOthers.isPending}
              disabled={(sessions.data?.length ?? 0) <= 1}
              onClick={() => revokeOthers.mutate()}
            >
              <LogOut /> Sign out all other devices
            </Button>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-lg border">
              {sessions.data?.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                  <Laptop className="size-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {describeAgent(s.userAgent)}
                      {s.current && <Badge variant="success">This device</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {s.ipAddress ?? 'Unknown IP'} · signed in {formatDateTime(s.createdAt)} ·
                      active {formatRelative(s.lastSeenAt)}
                    </p>
                  </div>
                  {!s.current && (
                    <Button variant="ghost" size="sm" onClick={() => revoke.mutate(s.id)}>
                      Sign out
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
