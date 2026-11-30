'use client';

import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { USER_STATUSES, USER_STATUS_LABELS } from '@school/shared';
import { inviteUserSchema, type InviteUserInput } from '@school/validation';
import { Button } from '@school/ui/button';
import { Avatar, AvatarFallback, Badge } from '@school/ui/display';
import { Input, NativeSelect } from '@school/ui/form-controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@school/ui/overlays';
import { initials } from '@school/ui/lib/utils';
import { api, type Paginated } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { RoleRow, UserRow } from '@/lib/types';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { applyServerErrors, Field, FormError } from '@/components/form';
import { PageHeader } from '@/components/page-header';
import { RoleAssignmentEditor } from '@/features/users/role-assignment-editor';
import { statusVariant } from '@/features/users/status';
import { UserSheet } from '@/features/users/user-sheet';

function InviteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const form = useForm<z.input<typeof inviteUserSchema>, unknown, InviteUserInput>({
    resolver: zodResolver(inviteUserSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      email: '',
      phone: null,
      roleAssignments: [],
      defaultCampusId: null,
    },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      await api.post('/users', values);
      toast.success('Invitation sent', {
        description: `${values.email} will receive a link to set a password.`,
      });
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      form.reset();
      onOpenChange(false);
    } catch (e) {
      if (!applyServerErrors(form, e))
        setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });
  const { errors } = form.formState;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Invite a user</DialogTitle>
          <DialogDescription>
            They will receive an email to set their password. Access is limited to the roles and
            campuses you assign.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          <FormError message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" error={errors.firstName?.message} required>
              {(p) => <Input {...p} {...form.register('firstName')} />}
            </Field>
            <Field label="Last name" error={errors.lastName?.message} required>
              {(p) => <Input {...p} {...form.register('lastName')} />}
            </Field>
            <Field label="Email" error={errors.email?.message} required>
              {(p) => <Input {...p} type="email" {...form.register('email')} />}
            </Field>
            <Field label="Phone" error={errors.phone?.message}>
              {(p) => <Input {...p} type="tel" {...form.register('phone')} />}
            </Field>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Roles</p>
            <RoleAssignmentEditor
              value={form
                .watch('roleAssignments')
                .map((a) => ({ ...a, expiresAt: a.expiresAt ?? null }))}
              onChange={(v) =>
                form.setValue('roleAssignments', v, { shouldValidate: form.formState.isSubmitted })
              }
              error={
                errors.roleAssignments?.message ??
                errors.roleAssignments?.root?.message ??
                (errors.roleAssignments?.[0]?.roleId ? 'Select a role for every row' : undefined)
              }
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function UsersPage() {
  const { can, campuses } = useSession();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [roleId, setRoleId] = useState('');
  const [campusFilter, setCampusFilter] = useState('');
  const roles = useQuery({
    queryKey: ['roles', 'options'],
    queryFn: () => api.get<Paginated<RoleRow>>('/roles', { pageSize: 100 }),
    enabled: can('roles:view'),
  });

  const columns = useMemo<AppColumnDef<UserRow>[]>(
    () => [
      {
        id: 'firstName',
        header: 'User',
        meta: { sortField: 'firstName', label: 'User' },
        cell: (c) => {
          const u = c.row.original;
          return (
            <div className="flex items-center gap-3">
              <Avatar>
                <AvatarFallback>{initials(u.firstName, u.lastName)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {u.firstName} {u.lastName}
                </p>
                <p className="truncate text-xs text-muted-foreground">{u.email}</p>
              </div>
            </div>
          );
        },
      },
      {
        id: 'roles',
        header: 'Roles',
        meta: { label: 'Roles' },
        cell: (c) => (
          <div className="flex max-w-md flex-wrap gap-1">
            {c.row.original.roles.slice(0, 3).map((r) => (
              <Badge key={r.id} variant="secondary" title={r.campus?.name ?? 'All campuses'}>
                {r.role.name}
                <span className="text-muted-foreground">· {r.campus?.code ?? 'All'}</span>
              </Badge>
            ))}
            {c.row.original.roles.length > 3 && (
              <Badge variant="outline">+{c.row.original.roles.length - 3}</Badge>
            )}
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: { sortField: 'status', label: 'Status' },
        cell: (c) => (
          <Badge variant={statusVariant(c.row.original.status)} dot>
            {USER_STATUS_LABELS[c.row.original.status]}
          </Badge>
        ),
      },
      {
        id: 'lastLoginAt',
        header: 'Last sign-in',
        meta: { sortField: 'lastLoginAt', label: 'Last sign-in' },
        cell: (c) => (
          <span className="text-muted-foreground">
            {formatRelative(c.row.original.lastLoginAt)}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Users"
        description="Everyone who can sign in to your organization, with their roles and campus access."
        actions={
          can('users:create') && (
            <Button onClick={() => setInviteOpen(true)}>
              <UserPlus /> Invite user
            </Button>
          )
        }
      />
      <DataTable<UserRow>
        endpoint="/users"
        queryKey={['users', 'list']}
        columns={columns}
        params={{
          status: status || undefined,
          roleId: roleId || undefined,
          campusId: campusFilter || undefined,
        }}
        searchPlaceholder="Search by name or email…"
        onRowClick={(u) => setSelected(u.id)}
        toolbar={
          <>
            <NativeSelect
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="h-8 w-auto text-xs"
            >
              <option value="">Any status</option>
              {USER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {USER_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
            {roles.data && (
              <NativeSelect
                aria-label="Role"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className="h-8 w-auto text-xs"
              >
                <option value="">Any role</option>
                {roles.data.items.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </NativeSelect>
            )}
            {campuses.length > 1 && (
              <NativeSelect
                aria-label="Campus"
                value={campusFilter}
                onChange={(e) => setCampusFilter(e.target.value)}
                className="h-8 w-auto text-xs"
              >
                <option value="">Any campus</option>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </>
        }
      />
      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />
      <UserSheet userId={selected} onOpenChange={(o) => !o && setSelected(null)} />
    </>
  );
}
