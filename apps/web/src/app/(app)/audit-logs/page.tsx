'use client';

import { useMemo, useState } from 'react';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  humanizeEnum,
  labelFor,
  type AuditAction,
} from '@school/shared';
import { Badge } from '@school/ui/display';
import { Input, NativeSelect } from '@school/ui/form-controls';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@school/ui/overlays';
import { formatDateTime } from '@/lib/format';
import type { AuditRow } from '@/lib/types';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';

const ACTION_TONE: Partial<
  Record<AuditAction, 'success' | 'info' | 'destructive' | 'warning' | 'violet' | 'muted'>
> = {
  CREATE: 'success',
  UPDATE: 'info',
  DELETE: 'destructive',
  LOGIN_FAILED: 'warning',
  SUSPEND: 'destructive',
  PERMISSIONS_CHANGED: 'violet',
  ROLE_ASSIGNED: 'violet',
  ROLE_REVOKED: 'warning',
  LOGIN: 'muted',
  LOGOUT: 'muted',
};

const MODULE_LABELS: Record<string, string> = {
  auth: 'Authentication',
  users: 'Users',
  roles: 'Roles',
  campuses: 'Campuses',
  organization: 'Organization',
  master_data: 'Master data',
  platform: 'Platform',
};

function renderValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

export default function AuditLogsPage() {
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const [action, setAction] = useState('');
  const [module, setModule] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const columns = useMemo<AppColumnDef<AuditRow>[]>(
    () => [
      {
        id: 'createdAt',
        header: 'When',
        meta: { label: 'When' },
        cell: (c) => (
          <span className="tabular-nums text-muted-foreground">
            {formatDateTime(c.row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'actor',
        header: 'User',
        meta: { label: 'User' },
        cell: (c) => <span className="font-medium">{c.row.original.actorName ?? 'System'}</span>,
      },
      {
        id: 'action',
        header: 'Action',
        meta: { label: 'Action' },
        cell: (c) => (
          <Badge variant={ACTION_TONE[c.row.original.action as AuditAction] ?? 'secondary'}>
            {labelFor(AUDIT_ACTION_LABELS, c.row.original.action as AuditAction)}
          </Badge>
        ),
      },
      {
        id: 'entity',
        header: 'Record type',
        meta: { label: 'Record type' },
        cell: (c) =>
          AUDIT_ENTITY_LABELS[c.row.original.entityType] ?? humanizeEnum(c.row.original.entityType),
      },
      {
        id: 'summary',
        header: 'Details',
        meta: { label: 'Details', className: 'max-w-md' },
        cell: (c) => (
          <span className="block max-w-md truncate text-muted-foreground">
            {c.row.original.summary ?? '—'}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Audit logs"
        description="A tamper-proof history of sign-ins and changes. Entries cannot be edited or deleted — not even by administrators."
      />
      <DataTable<AuditRow>
        endpoint="/audit-logs"
        queryKey={['audit-logs']}
        columns={columns}
        params={{
          action: action || undefined,
          module: module || undefined,
          from: from || undefined,
          to: to || undefined,
        }}
        searchPlaceholder="Search details…"
        emptyTitle="No audit entries match"
        onRowClick={setSelected}
        pageSize={25}
        toolbar={
          <>
            <NativeSelect
              aria-label="Action"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="h-8 w-auto text-xs"
            >
              <option value="">Any action</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {AUDIT_ACTION_LABELS[a]}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Module"
              value={module}
              onChange={(e) => setModule(e.target.value)}
              className="h-8 w-auto text-xs"
            >
              <option value="">Any module</option>
              {Object.entries(MODULE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </NativeSelect>
            <Input
              aria-label="From date"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 w-auto text-xs"
            />
            <Input
              aria-label="To date"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 w-auto text-xs"
            />
          </>
        }
      />
      <Sheet open={selected !== null} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent>
          {selected && (
            <>
              <div className="space-y-1 pr-8">
                <SheetTitle>
                  {labelFor(AUDIT_ACTION_LABELS, selected.action as AuditAction)}
                </SheetTitle>
                <SheetDescription>{selected.summary}</SheetDescription>
              </div>
              <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2 rounded-lg border p-4 text-sm">
                <dt className="text-muted-foreground">When</dt>
                <dd>{formatDateTime(selected.createdAt)}</dd>
                <dt className="text-muted-foreground">User</dt>
                <dd>{selected.actorName ?? 'System'}</dd>
                <dt className="text-muted-foreground">Module</dt>
                <dd>{MODULE_LABELS[selected.module] ?? humanizeEnum(selected.module)}</dd>
                <dt className="text-muted-foreground">Record type</dt>
                <dd>
                  {AUDIT_ENTITY_LABELS[selected.entityType] ?? humanizeEnum(selected.entityType)}
                </dd>
                <dt className="text-muted-foreground">IP address</dt>
                <dd>{selected.ipAddress ?? '—'}</dd>
              </dl>
              <div>
                <h3 className="mb-2 text-sm font-semibold">Changes</h3>
                {selected.changes && Object.keys(selected.changes).length ? (
                  <div className="overflow-hidden rounded-lg border">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 text-left font-medium">Field</th>
                          <th className="px-3 py-2 text-left font-medium">Before</th>
                          <th className="px-3 py-2 text-left font-medium">After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(selected.changes).map(([field, change]) => (
                          <tr key={field} className="border-t align-top">
                            <td className="px-3 py-2 font-medium">
                              {humanizeEnum(field.replace(/([A-Z])/g, '_$1'))}
                            </td>
                            <td className="break-all px-3 py-2 text-destructive/80 line-through decoration-destructive/40">
                              {renderValue(change.from)}
                            </td>
                            <td className="break-all px-3 py-2 text-[oklch(0.45_0.12_155)] dark:text-success">
                              {renderValue(change.to)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No field-level changes for this event.
                  </p>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
