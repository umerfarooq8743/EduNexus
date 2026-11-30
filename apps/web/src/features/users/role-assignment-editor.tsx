'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@school/ui/button';
import { Input, NativeSelect } from '@school/ui/form-controls';
import { api, type Paginated } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { RoleRow } from '@/lib/types';

export interface AssignmentDraft {
  roleId: string;
  campusId: string | null;
  expiresAt: string | null;
}

/**
 * Builds role assignments: a role, where it applies (all campuses or one campus) and an
 * optional expiry for temporary access. The API rejects assignments that would grant
 * more than the current user holds.
 */
export function RoleAssignmentEditor({
  value,
  onChange,
  error,
}: {
  value: AssignmentDraft[];
  onChange: (v: AssignmentDraft[]) => void;
  error?: string;
}) {
  const { campuses } = useSession();
  const roles = useQuery({
    queryKey: ['roles', 'options'],
    queryFn: () => api.get<Paginated<RoleRow>>('/roles', { pageSize: 100 }),
  });

  const update = (i: number, patch: Partial<AssignmentDraft>) =>
    onChange(value.map((a, idx) => (idx === i ? { ...a, ...patch } : a)));

  return (
    <div className="space-y-2">
      {value.length === 0 && (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
          No roles assigned.
        </p>
      )}
      {value.map((a, i) => (
        <div
          key={i}
          className="grid gap-2 rounded-lg border bg-muted/30 p-2 sm:grid-cols-[1.3fr_1fr_1fr_36px]"
        >
          <NativeSelect
            aria-label="Role"
            value={a.roleId}
            onChange={(e) => update(i, { roleId: e.target.value })}
          >
            <option value="">Select role…</option>
            {roles.data?.items.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Applies to"
            value={a.campusId ?? ''}
            onChange={(e) => update(i, { campusId: e.target.value || null })}
          >
            <option value="">All campuses</option>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <Input
            aria-label="Expires on (optional)"
            type="date"
            value={a.expiresAt ? a.expiresAt.slice(0, 10) : ''}
            onChange={(e) =>
              update(i, {
                expiresAt: e.target.value
                  ? new Date(`${e.target.value}T23:59:59`).toISOString()
                  : null,
              })
            }
            title="Optional expiry for temporary access"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="self-center"
            onClick={() => onChange(value.filter((_, idx) => idx !== i))}
            aria-label="Remove role"
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([
              ...value,
              {
                roleId: '',
                campusId: campuses.length === 1 ? campuses[0]!.id : null,
                expiresAt: null,
              },
            ])
          }
        >
          <Plus /> Add role
        </Button>
        <p className="text-xs text-muted-foreground">Leave the date empty for permanent access.</p>
      </div>
      {error && <p className="text-xs font-medium text-destructive">{error}</p>}
    </div>
  );
}
