'use client';

import { useMemo, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CAMPUS_STATUS_LABELS, CAMPUS_STATUSES } from '@school/shared';
import { createCampusSchema, updateCampusSchema, type CreateCampusInput } from '@school/validation';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { Input, NativeSelect } from '@school/ui/form-controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@school/ui/overlays';
import { api, type Paginated } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { CampusRow, UserRow } from '@/lib/types';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { applyServerErrors, Field, FormError } from '@/components/form';
import { PageHeader } from '@/components/page-header';

type FormValues = Omit<CreateCampusInput, 'address'> & {
  address: { city: string | null; country: string | null; line1: string | null };
};

function CampusDialog({
  campus,
  open,
  onOpenChange,
}: {
  campus: CampusRow | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { canAny } = useSession();
  const [error, setError] = useState<string>();
  const isEdit = campus !== null;
  const defaults = useMemo<FormValues>(
    () => ({
      name: campus?.name ?? '',
      code: campus?.code ?? '',
      email: campus?.email ?? '',
      phone: campus?.phone ?? '',
      logoUrl: null,
      capacity: campus?.capacity ?? null,
      status: campus?.status ?? 'ACTIVE',
      principalUserId: campus?.principalUserId ?? null,
      administratorUserId: campus?.administratorUserId ?? null,
      address: {
        line1: campus?.address?.['line1'] ?? '',
        city: campus?.address?.['city'] ?? '',
        country: campus?.address?.['country'] ?? '',
      },
    }),
    [campus],
  );
  const form = useForm<FormValues>({
    resolver: zodResolver(
      (isEdit ? updateCampusSchema : createCampusSchema) as never,
    ) as unknown as Resolver<FormValues>,
    values: open ? defaults : undefined,
  });
  const users = useQuery({
    queryKey: ['users', 'options'],
    queryFn: () => api.get<Paginated<UserRow>>('/users', { pageSize: 100, status: 'ACTIVE' }),
    enabled: open && canAny('users:view'),
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(undefined);
    try {
      if (isEdit) await api.patch(`/campuses/${campus.id}`, values);
      else await api.post('/campuses', values);
      toast.success(isEdit ? 'Campus updated' : 'Campus created');
      await queryClient.invalidateQueries({ queryKey: ['campuses'] });
      onOpenChange(false);
    } catch (e) {
      if (!applyServerErrors(form, e))
        setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  const errors = form.formState.errors;
  const userSelect = (name: 'principalUserId' | 'administratorUserId', label: string) => (
    <Field label={label} error={errors[name]?.message}>
      {(p) => (
        <NativeSelect
          {...p}
          {...form.register(name, { setValueAs: (v: string) => (v === '' ? null : v) })}
          disabled={!users.data}
        >
          <option value="">Not assigned</option>
          {users.data?.items.map((u) => (
            <option key={u.id} value={u.id}>
              {u.firstName} {u.lastName}
            </option>
          ))}
        </NativeSelect>
      )}
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit campus' : 'New campus'}</DialogTitle>
          <DialogDescription>
            Campuses isolate classes, students, staff and finances. Users only see campuses they are
            assigned to.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          <FormError message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Campus name" error={errors.name?.message} required>
              {(p) => <Input {...p} {...form.register('name')} />}
            </Field>
            <Field
              label="Code"
              error={errors.code?.message}
              required
              hint="Short unique code, e.g. MAIN"
            >
              {(p) => <Input {...p} {...form.register('code')} />}
            </Field>
            <Field label="Email" error={errors.email?.message}>
              {(p) => <Input {...p} type="email" {...form.register('email')} />}
            </Field>
            <Field label="Phone" error={errors.phone?.message}>
              {(p) => <Input {...p} type="tel" {...form.register('phone')} />}
            </Field>
            <Field label="Street address" className="sm:col-span-2">
              {(p) => <Input {...p} {...form.register('address.line1')} />}
            </Field>
            <Field label="City">{(p) => <Input {...p} {...form.register('address.city')} />}</Field>
            <Field label="Country">
              {(p) => <Input {...p} {...form.register('address.country')} />}
            </Field>
            <Field label="Student capacity" error={errors.capacity?.message}>
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={0}
                  {...form.register('capacity', {
                    setValueAs: (v: string) => (v === '' ? null : Number(v)),
                  })}
                />
              )}
            </Field>
            <Field label="Status" error={errors.status?.message}>
              {(p) => (
                <NativeSelect {...p} {...form.register('status')}>
                  {CAMPUS_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {CAMPUS_STATUS_LABELS[s]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            {canAny('users:view') && userSelect('principalUserId', 'Principal')}
            {canAny('users:view') && userSelect('administratorUserId', 'Campus administrator')}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              {isEdit ? 'Save changes' : 'Create campus'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function CampusesPage() {
  const queryClient = useQueryClient();
  const { canAny, can } = useSession();
  const [editing, setEditing] = useState<CampusRow | null>(null);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<CampusRow | null>(null);
  const remove = useMutation({
    mutationFn: (c: CampusRow) => api.delete(`/campuses/${c.id}`),
    onSuccess: async () => {
      toast.success('Campus deleted');
      await queryClient.invalidateQueries({ queryKey: ['campuses'] });
    },
  });

  const columns = useMemo<AppColumnDef<CampusRow>[]>(
    () => [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Campus',
        meta: { sortField: 'name', label: 'Campus' },
        cell: (c) => (
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-gradient-to-br from-primary/12 to-violet/10 text-primary">
              <Building2 className="size-4" />
            </div>
            <div>
              <p className="font-medium">{c.row.original.name}</p>
              <p className="text-xs text-muted-foreground">
                {c.row.original.address?.['city'] ?? '—'}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: 'code',
        accessorKey: 'code',
        header: 'Code',
        meta: { sortField: 'code', label: 'Code' },
        cell: (c) => (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
            {c.row.original.code}
          </code>
        ),
      },
      {
        id: 'principal',
        header: 'Principal',
        meta: { label: 'Principal' },
        cell: (c) =>
          c.row.original.principal ? (
            `${c.row.original.principal.firstName} ${c.row.original.principal.lastName}`
          ) : (
            <span className="text-muted-foreground">Not assigned</span>
          ),
      },
      {
        id: 'classes',
        header: 'Classes',
        meta: { label: 'Classes' },
        cell: (c) => <span className="tabular-nums">{c.row.original._count?.classes ?? 0}</span>,
      },
      {
        id: 'sections',
        header: 'Sections',
        meta: { label: 'Sections' },
        cell: (c) => <span className="tabular-nums">{c.row.original._count?.sections ?? 0}</span>,
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: 'Status',
        meta: { sortField: 'status', label: 'Status' },
        cell: (c) => (
          <Badge variant={c.row.original.status === 'ACTIVE' ? 'success' : 'muted'} dot>
            {CAMPUS_STATUS_LABELS[c.row.original.status]}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableHiding: false,
        meta: { className: 'w-12 text-right' },
        cell: (c) =>
          can('campuses:edit') || canAny('campuses:delete') ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Campus actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    setEditing(c.row.original);
                    setOpen(true);
                  }}
                >
                  <Pencil /> Edit
                </DropdownMenuItem>
                {canAny('campuses:delete') && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => setDeleting(c.row.original)}
                    >
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null,
      },
    ],
    [can, canAny],
  );

  return (
    <>
      <PageHeader
        title="Campuses"
        description="Schools and branches in your organization. Each campus keeps its own classes, staff assignments and records."
        actions={
          canAny('campuses:create') && (
            <Button
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus /> Add campus
            </Button>
          )
        }
      />
      <DataTable<CampusRow>
        endpoint="/campuses"
        queryKey={['campuses']}
        columns={columns}
        searchPlaceholder="Search campuses…"
        emptyTitle="No campuses yet"
        onRowClick={(c) => {
          setEditing(c);
          setOpen(true);
        }}
      />
      <CampusDialog campus={editing} open={open} onOpenChange={setOpen} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'campus'}?`}
        description="Only empty campuses can be deleted. Campuses with classes or assigned users should be deactivated instead."
        confirmLabel="Delete campus"
        destructive
        onConfirm={() => remove.mutateAsync(deleting!)}
      />
    </>
  );
}
