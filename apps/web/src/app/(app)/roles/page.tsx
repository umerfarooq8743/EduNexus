'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Lock, Plus, ShieldCheck } from 'lucide-react';
import { ROLE_SCOPE_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { useSession } from '@/lib/session';
import type { RoleRow } from '@/lib/types';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';

export default function RolesPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const columns = useMemo<AppColumnDef<RoleRow>[]>(
    () => [
      {
        id: 'name',
        header: 'Role',
        meta: { sortField: 'name', label: 'Role' },
        cell: (c) => {
          const r = c.row.original;
          return (
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary/12 to-violet/10 text-primary">
                {r.isSystem ? <Lock className="size-4" /> : <ShieldCheck className="size-4" />}
              </div>
              <div className="min-w-0 whitespace-normal">
                <p className="font-medium">{r.name}</p>
                <p className="line-clamp-1 max-w-lg text-xs text-muted-foreground">
                  {r.description ?? '—'}
                </p>
              </div>
            </div>
          );
        },
      },
      {
        id: 'type',
        header: 'Type',
        meta: { label: 'Type' },
        cell: (c) => (
          <Badge variant={c.row.original.isSystem ? 'muted' : 'violet'}>
            {c.row.original.isSystem ? 'System' : 'Custom'}
          </Badge>
        ),
      },
      {
        id: 'scope',
        header: 'Default scope',
        meta: { label: 'Default scope' },
        cell: (c) => (
          <span className="text-muted-foreground">
            {ROLE_SCOPE_LABELS[c.row.original.defaultScope]}
          </span>
        ),
      },
      {
        id: 'permissions',
        header: 'Permissions',
        meta: { label: 'Permissions' },
        cell: (c) => <span className="tabular-nums">{c.row.original.permissionCount}</span>,
      },
      {
        id: 'users',
        header: 'Assigned',
        meta: { label: 'Assigned' },
        cell: (c) => <span className="tabular-nums">{c.row.original.activeAssignmentCount}</span>,
      },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="System roles are kept up to date automatically. Clone one to create a custom role with exactly the access you need."
        actions={
          canAny('roles:create') && (
            <Button asChild>
              <Link href="/roles/new">
                <Plus /> New role
              </Link>
            </Button>
          )
        }
      />
      <DataTable<RoleRow>
        endpoint="/roles"
        queryKey={['roles', 'list']}
        columns={columns}
        searchPlaceholder="Search roles…"
        onRowClick={(r) => router.push(`/roles/${r.id}`)}
        pageSize={50}
      />
    </>
  );
}
