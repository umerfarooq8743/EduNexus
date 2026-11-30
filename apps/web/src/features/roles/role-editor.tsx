'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Lock, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ROLE_SCOPES, ROLE_SCOPE_LABELS, type PermissionKey } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent } from '@school/ui/display';
import { Input, NativeSelect, Textarea } from '@school/ui/form-controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@school/ui/overlays';
import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { RoleDetail } from '@/lib/types';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Field, FormError, useUnsavedChangesWarning } from '@/components/form';
import { PageHeader } from '@/components/page-header';
import { PermissionMatrix } from './permission-matrix';

export function RoleEditor({ role }: { role: RoleDetail | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { canAny } = useSession();
  const isNew = role === null;
  const readOnly = role?.isSystem === true || !canAny(isNew ? 'roles:create' : 'roles:edit');

  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [scope, setScope] = useState<'ORGANIZATION' | 'CAMPUS'>(role?.defaultScope ?? 'CAMPUS');
  const [permissions, setPermissions] = useState<Set<PermissionKey>>(
    new Set(role?.permissions ?? []),
  );
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneName, setCloneName] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  useUnsavedChangesWarning(dirty && !readOnly);

  useEffect(() => {
    if (role) {
      setName(role.name);
      setDescription(role.description ?? '');
      setScope(role.defaultScope);
      setPermissions(new Set(role.permissions));
      setDirty(false);
    }
  }, [role]);

  const save = useMutation({
    mutationFn: () => {
      const body = { name, description, defaultScope: scope, permissions: [...permissions] };
      return isNew
        ? api.post<RoleDetail>('/roles', body)
        : api.patch<RoleDetail>(`/roles/${role.id}`, body);
    },
    meta: { silent: true },
    onSuccess: async (saved) => {
      toast.success(isNew ? 'Role created' : 'Role saved');
      setDirty(false);
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      if (isNew) router.replace(`/roles/${saved.id}`);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.issues.length)
        setNameError(e.issues.find((i) => i.path === 'name')?.message);
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    },
  });

  const clone = useMutation({
    mutationFn: () => api.post<RoleDetail>(`/roles/${role!.id}/clone`, { name: cloneName }),
    onSuccess: async (created) => {
      toast.success('Role cloned');
      setCloneOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      router.push(`/roles/${created.id}`);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/roles/${role!.id}`),
    onSuccess: async () => {
      toast.success('Role deleted');
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      router.replace('/roles');
    },
  });

  return (
    <>
      <PageHeader
        title={isNew ? 'New role' : role.name}
        description={
          isNew
            ? 'Choose exactly which modules and actions this role can use.'
            : (role.description ?? undefined)
        }
        actions={
          <>
            {!isNew && canAny('roles:create') && (
              <Button
                variant="outline"
                onClick={() => {
                  setCloneName(`${role.name} (custom)`);
                  setCloneOpen(true);
                }}
              >
                <Copy /> Clone
              </Button>
            )}
            {!isNew && !role.isSystem && canAny('roles:delete') && (
              <Button
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 /> Delete
              </Button>
            )}
            {!readOnly && (
              <Button
                loading={save.isPending}
                disabled={!dirty && !isNew}
                onClick={() => save.mutate()}
              >
                <Save /> {isNew ? 'Create role' : 'Save changes'}
              </Button>
            )}
          </>
        }
      />

      {role?.isSystem && (
        <Alert variant="info" className="mb-6">
          <Lock />
          <div>
            <p className="font-medium">This is a managed system role</p>
            <p className="text-muted-foreground">
              Its permissions follow the platform defaults and update automatically. Clone it to
              make a custom version you can edit.
            </p>
          </div>
        </Alert>
      )}

      <div className="mb-6 grid gap-4">
        <FormError message={error} />
        <Card>
          <CardContent className="grid gap-4 p-5 md:grid-cols-[1fr_1fr_220px]">
            <Field label="Role name" error={nameError} required>
              {(p) => (
                <Input
                  {...p}
                  value={name}
                  disabled={readOnly}
                  onChange={(e) => {
                    setName(e.target.value);
                    setDirty(true);
                  }}
                />
              )}
            </Field>
            <Field label="Description">
              {(p) => (
                <Textarea
                  {...p}
                  rows={1}
                  className="min-h-9"
                  value={description}
                  disabled={readOnly}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setDirty(true);
                  }}
                />
              )}
            </Field>
            <Field label="Default scope" hint="Suggested scope when assigning this role.">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={scope}
                  disabled={readOnly}
                  onChange={(e) => {
                    setScope(e.target.value as 'ORGANIZATION' | 'CAMPUS');
                    setDirty(true);
                  }}
                >
                  {ROLE_SCOPES.map((s) => (
                    <option key={s} value={s}>
                      {ROLE_SCOPE_LABELS[s]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          </CardContent>
        </Card>
      </div>

      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Permissions</h2>
        <Badge variant="secondary">{permissions.size} selected</Badge>
      </div>
      <PermissionMatrix
        value={permissions}
        readOnly={readOnly}
        onChange={(next) => {
          setPermissions(next);
          setDirty(true);
        }}
      />

      <Dialog open={cloneOpen} onOpenChange={setCloneOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Clone role</DialogTitle>
            <DialogDescription>
              Creates an editable custom role with the same permissions.
            </DialogDescription>
          </DialogHeader>
          <Field label="New role name" required>
            {(p) => (
              <Input
                {...p}
                value={cloneName}
                onChange={(e) => setCloneName(e.target.value)}
                autoFocus
              />
            )}
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloneOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={clone.isPending}
              disabled={!cloneName.trim()}
              onClick={() => clone.mutate()}
            >
              Clone role
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this role?"
        description="Roles that are still assigned to users cannot be deleted."
        confirmLabel="Delete role"
        destructive
        onConfirm={() => remove.mutateAsync()}
      />
    </>
  );
}
