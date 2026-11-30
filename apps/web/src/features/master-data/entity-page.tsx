'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { LOOKUP_TYPES, LOOKUP_TYPE_LABELS, type PermissionKey } from '@school/shared';
import { Button } from '@school/ui/button';
import { Badge } from '@school/ui/display';
import { NativeSelect } from '@school/ui/form-controls';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@school/ui/overlays';
import { api, type Paginated } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { PageHeader } from '@/components/page-header';
import type { EntityConfig, Row } from './config';
import { EntityFormDialog } from './entity-form';

function FilterSelect({
  label,
  value,
  onChange,
  endpoint,
  labelKey,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  endpoint: string;
  labelKey: string;
}) {
  const { campusId } = useSession();
  const { data } = useQuery({
    queryKey: ['relation', endpoint, 'filter', campusId],
    queryFn: () => api.get<Paginated<Row>>(endpoint, { pageSize: 100 }),
  });
  return (
    <NativeSelect
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 w-auto min-w-40 text-xs"
    >
      <option value="">All {label.toLowerCase()}</option>
      {data?.items.map((r) => (
        <option key={r.id} value={r.id}>
          {(r['schoolClass'] as { name?: string } | undefined)?.name
            ? `${(r['schoolClass'] as { name: string }).name} – `
            : ''}
          {String(r[labelKey])}
        </option>
      ))}
    </NativeSelect>
  );
}

export function EntityPage({ config }: { config: EntityConfig }) {
  const queryClient = useQueryClient();
  const { can, campuses } = useSession();
  const [editing, setEditing] = useState<Row | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'' | 'true' | 'false'>('');

  const perm = (action: 'create' | 'edit' | 'delete') => `master_data:${action}` as PermissionKey;
  const canCreate = can(perm('create'));
  const canEdit = can(perm('edit'));
  const canDelete = can(perm('delete'));

  const toggle = useMutation({
    mutationFn: (row: Row) =>
      api.patch<Row>(`/master-data/${config.key}/${row.id}/status`, { isActive: !row.isActive }),
    onSuccess: async (row) => {
      toast.success(row.isActive ? 'Activated' : 'Deactivated');
      await queryClient.invalidateQueries({ queryKey: ['master-data', config.key] });
    },
  });
  const remove = useMutation({
    mutationFn: (row: Row) => api.delete(`/master-data/${config.key}/${row.id}`),
    onSuccess: async () => {
      toast.success('Deleted');
      await queryClient.invalidateQueries({ queryKey: ['master-data', config.key] });
    },
  });

  const columns = useMemo<AppColumnDef<Row>[]>(
    () => [
      ...config.columns,
      {
        id: 'isActive',
        accessorFn: (r) => r.isActive,
        header: 'Status',
        cell: (c) =>
          c.getValue() === false ? (
            <Badge variant="muted">Inactive</Badge>
          ) : (
            <Badge variant="success" dot>
              Active
            </Badge>
          ),
        meta: { label: 'Status' },
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableHiding: false,
        meta: { className: 'w-12 text-right' },
        cell: (c) => {
          const row = c.row.original;
          if (!canEdit && !canDelete) return null;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Row actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {canEdit && (
                  <DropdownMenuItem
                    onSelect={() => {
                      setEditing(row);
                      setFormOpen(true);
                    }}
                  >
                    <Pencil /> Edit
                  </DropdownMenuItem>
                )}
                {canEdit && (
                  <DropdownMenuItem onSelect={() => toggle.mutate(row)}>
                    <Power /> {row.isActive === false ? 'Activate' : 'Deactivate'}
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(row)}>
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [config.columns, canEdit, canDelete, toggle],
  );

  const setFilter = (key: string, value: string) => setFilters((f) => ({ ...f, [key]: value }));
  const params = {
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    isActive: status || undefined,
  };

  return (
    <>
      <PageHeader
        title={config.title}
        description={config.description}
        actions={
          canCreate && (
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus /> Add {config.singular}
            </Button>
          )
        }
      />
      <DataTable<Row>
        endpoint={`/master-data/${config.key}`}
        queryKey={['master-data', config.key]}
        columns={columns}
        params={params}
        searchPlaceholder={`Search ${config.title.toLowerCase()}…`}
        emptyTitle={`No ${config.title.toLowerCase()} yet`}
        emptyDescription={
          canCreate ? `Add the first ${config.singular} to get started.` : undefined
        }
        onRowClick={
          canEdit
            ? (row) => {
                setEditing(row);
                setFormOpen(true);
              }
            : undefined
        }
        toolbar={
          <>
            {config.filters?.includes('campus') && campuses.length > 1 && (
              <NativeSelect
                aria-label="Campus"
                value={filters['campusId'] ?? ''}
                onChange={(e) => setFilter('campusId', e.target.value)}
                className="h-8 w-auto min-w-40 text-xs"
              >
                <option value="">All campuses</option>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            )}
            {config.filters?.includes('lookupType') && (
              <NativeSelect
                aria-label="List"
                value={filters['type'] ?? ''}
                onChange={(e) => setFilter('type', e.target.value)}
                className="h-8 w-auto min-w-44 text-xs"
              >
                <option value="">All lists</option>
                {LOOKUP_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {LOOKUP_TYPE_LABELS[t]}
                  </option>
                ))}
              </NativeSelect>
            )}
            {config.filters?.includes('class') && (
              <FilterSelect
                label="Classes"
                value={filters['classId'] ?? ''}
                onChange={(v) => setFilter('classId', v)}
                endpoint="/master-data/classes"
                labelKey="name"
              />
            )}
            {config.filters?.includes('shift') && (
              <FilterSelect
                label="Shifts"
                value={filters['shiftId'] ?? ''}
                onChange={(v) => setFilter('shiftId', v)}
                endpoint="/master-data/shifts"
                labelKey="name"
              />
            )}
            {config.filters?.includes('academicYear') && (
              <FilterSelect
                label="Academic years"
                value={filters['academicYearId'] ?? ''}
                onChange={(v) => setFilter('academicYearId', v)}
                endpoint="/master-data/academic-years"
                labelKey="name"
              />
            )}
            <NativeSelect
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value as '' | 'true' | 'false')}
              className="h-8 w-auto text-xs"
            >
              <option value="">Any status</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </NativeSelect>
          </>
        }
      />
      <EntityFormDialog
        config={config}
        record={editing}
        open={formOpen}
        onOpenChange={setFormOpen}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete this ${config.singular}?`}
        description="Records that are already used elsewhere cannot be deleted — deactivate them instead. This action is recorded in the audit log."
        confirmLabel="Delete"
        destructive
        onConfirm={() => remove.mutateAsync(deleting!)}
      />
    </>
  );
}
