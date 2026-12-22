'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, KeyRound, LogOut, Mail, RotateCcw, Save, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { USER_STATUS_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import {
  Avatar,
  AvatarFallback,
  Badge,
  Separator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@school/ui/display';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@school/ui/overlays';
import { initials } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { formatDateTime, formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { UserRow } from '@/lib/types';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { RoleAssignmentEditor, type AssignmentDraft } from './role-assignment-editor';
import { statusVariant } from './status';

interface RoleHistoryRow {
  id: string;
  campusId: string | null;
  createdAt: string;
  revokedAt: string | null;
  expiresAt: string | null;
  role: { name: string };
  campus: { name: string } | null;
  grantedBy: { firstName: string; lastName: string } | null;
  revokedBy: { firstName: string; lastName: string } | null;
}
interface LoginRow {
  id: string;
  success: boolean;
  reason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

const LOGIN_REASONS: Record<string, string> = {
  BAD_PASSWORD: 'Wrong password',
  BAD_CODE: 'Wrong two-step code',
  CODE_NEEDED: 'Asked for two-step code',
  LOCKED: 'Account locked',
  LOCKED_NOW: 'Locked after failures',
  UNKNOWN_EMAIL: 'Unknown email',
  NO_PASSWORD: 'Invitation not accepted',
  STATUS_SUSPENDED: 'Account suspended',
  STATUS_INVITED: 'Invitation pending',
  STATUS_DEACTIVATED: 'Account deactivated',
  ORG_INACTIVE: 'Organization inactive',
};

export function UserSheet({
  userId,
  onOpenChange,
}: {
  userId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { can, user: me } = useSession();
  const [assignments, setAssignments] = useState<AssignmentDraft[]>([]);
  const [confirm, setConfirm] = useState<'suspend' | 'delete' | 'reset-mfa' | null>(null);

  const user = useQuery({
    queryKey: ['users', userId],
    queryFn: () => api.get<UserRow>(`/users/${userId}`),
    enabled: !!userId,
  });
  const history = useQuery({
    queryKey: ['users', userId, 'roles-history'],
    queryFn: () => api.get<RoleHistoryRow[]>(`/users/${userId}/role-history`),
    enabled: !!userId,
  });
  const logins = useQuery({
    queryKey: ['users', userId, 'logins'],
    queryFn: () => api.get<LoginRow[]>(`/users/${userId}/login-history`),
    enabled: !!userId,
  });

  useEffect(() => {
    if (user.data)
      setAssignments(
        user.data.roles.map((r) => ({
          roleId: r.roleId,
          campusId: r.campusId,
          expiresAt: r.expiresAt,
        })),
      );
  }, [user.data]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['users'] });
  };
  const action = useMutation({
    mutationFn: (path: string) => api.post(`/users/${userId}/${path}`),
    onSuccess: async (_d, path) => {
      toast.success(
        {
          suspend: 'User suspended',
          reactivate: 'User reactivated',
          'resend-invitation': 'Invitation sent again',
          'revoke-sessions': 'User signed out everywhere',
          'reset-mfa': 'Two-step sign-in reset',
        }[path] ?? 'Done',
      );
      await refresh();
    },
  });
  const saveRoles = useMutation({
    mutationFn: () =>
      api.put(`/users/${userId}/roles`, { roleAssignments: assignments.filter((a) => a.roleId) }),
    onSuccess: async () => {
      toast.success('Roles updated');
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/users/${userId}`),
    onSuccess: async () => {
      toast.success('User deleted');
      onOpenChange(false);
      await refresh();
    },
  });

  const u = user.data;
  const isSelf = u?.id === me.id;
  const canManage = can('users:manage') && !isSelf;

  return (
    <Sheet open={!!userId} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-2xl">
        {u ? (
          <>
            <div className="flex items-start gap-4 pr-8">
              <Avatar className="size-14">
                <AvatarFallback className="text-base">
                  {initials(u.firstName, u.lastName)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1 space-y-1">
                <SheetTitle className="truncate">
                  {u.firstName} {u.lastName}
                </SheetTitle>
                <SheetDescription className="truncate">{u.email}</SheetDescription>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Badge variant={statusVariant(u.status)} dot>
                    {USER_STATUS_LABELS[u.status]}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    Last sign-in {formatRelative(u.lastLoginAt)}
                  </span>
                </div>
              </div>
            </div>

            {canManage && (
              <div className="flex flex-wrap gap-2">
                {u.status === 'INVITED' && can('users:create') && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={action.isPending && action.variables === 'resend-invitation'}
                    onClick={() => action.mutate('resend-invitation')}
                  >
                    <Mail /> Resend invitation
                  </Button>
                )}
                {u.status === 'SUSPENDED' ? (
                  <Button size="sm" variant="outline" onClick={() => action.mutate('reactivate')}>
                    <RotateCcw /> Reactivate
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setConfirm('suspend')}>
                    <Ban /> Suspend
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => action.mutate('revoke-sessions')}
                >
                  <LogOut /> Sign out everywhere
                </Button>
                {user.data.mfaEnabledAt && (
                  <Button size="sm" variant="outline" onClick={() => setConfirm('reset-mfa')}>
                    <ShieldOff /> Reset two-step sign-in
                  </Button>
                )}
                {can('users:delete') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setConfirm('delete')}
                  >
                    <Trash2 /> Delete
                  </Button>
                )}
              </div>
            )}

            <Separator />

            <Tabs defaultValue="roles">
              <TabsList>
                <TabsTrigger value="roles">
                  <ShieldCheck /> Roles
                </TabsTrigger>
                <TabsTrigger value="history">Role history</TabsTrigger>
                <TabsTrigger value="logins">
                  <KeyRound /> Sign-ins
                </TabsTrigger>
              </TabsList>
              <TabsContent value="roles" className="space-y-3">
                {canManage ? (
                  <>
                    <RoleAssignmentEditor value={assignments} onChange={setAssignments} />
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        loading={saveRoles.isPending}
                        onClick={() => saveRoles.mutate()}
                      >
                        <Save /> Save roles
                      </Button>
                    </div>
                  </>
                ) : (
                  <ul className="space-y-2">
                    {u.roles.map((r) => (
                      <li
                        key={r.id}
                        className="flex items-center justify-between rounded-lg border p-3 text-sm"
                      >
                        <span className="font-medium">{r.role.name}</span>
                        <span className="text-muted-foreground">
                          {r.campus?.name ?? 'All campuses'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>
              <TabsContent value="history">
                <ol className="relative space-y-4 border-l pl-5">
                  {history.data?.map((h) => (
                    <li key={h.id} className="relative">
                      <span
                        className={`absolute -left-[26px] top-1 size-3 rounded-full ring-4 ring-card ${h.revokedAt ? 'bg-muted-foreground/40' : 'bg-success'}`}
                      />
                      <p className="text-sm font-medium">
                        {h.role.name}{' '}
                        <span className="font-normal text-muted-foreground">
                          · {h.campus?.name ?? 'All campuses'}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Granted {formatDateTime(h.createdAt)}
                        {h.grantedBy ? ` by ${h.grantedBy.firstName} ${h.grantedBy.lastName}` : ''}
                        {h.expiresAt ? ` · expires ${formatDateTime(h.expiresAt)}` : ''}
                      </p>
                      {h.revokedAt && (
                        <p className="text-xs text-muted-foreground">
                          Revoked {formatDateTime(h.revokedAt)}
                          {h.revokedBy
                            ? ` by ${h.revokedBy.firstName} ${h.revokedBy.lastName}`
                            : ''}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </TabsContent>
              <TabsContent value="logins">
                {logins.data?.length ? (
                  <ul className="divide-y rounded-lg border">
                    {logins.data.map((l) => (
                      <li key={l.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                        <Badge variant={l.success ? 'success' : 'destructive'}>
                          {l.success ? 'Success' : (LOGIN_REASONS[l.reason ?? ''] ?? 'Failed')}
                        </Badge>
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          {l.ipAddress ?? 'Unknown IP'}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {formatDateTime(l.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No sign-in activity recorded.</p>
                )}
              </TabsContent>
            </Tabs>
          </>
        ) : (
          <SheetTitle className="text-muted-foreground">Loading…</SheetTitle>
        )}
        <ConfirmDialog
          open={confirm === 'suspend'}
          onOpenChange={(o) => !o && setConfirm(null)}
          title="Suspend this user?"
          description="They will be signed out immediately and cannot sign in until reactivated."
          confirmLabel="Suspend user"
          destructive
          onConfirm={() => action.mutateAsync('suspend')}
        />
        <ConfirmDialog
          open={confirm === 'reset-mfa'}
          onOpenChange={(o) => !o && setConfirm(null)}
          title="Reset two-step sign-in?"
          description="Do this only if you are sure who is asking. They are signed out everywhere, and their password alone is then enough to sign in."
          confirmLabel="Reset"
          destructive
          onConfirm={() => action.mutateAsync('reset-mfa')}
        />
        <ConfirmDialog
          open={confirm === 'delete'}
          onOpenChange={(o) => !o && setConfirm(null)}
          title="Delete this user?"
          description="The account is deactivated and all roles revoked. Their history remains in the audit log."
          confirmLabel="Delete user"
          destructive
          onConfirm={() => remove.mutateAsync()}
        />
      </SheetContent>
    </Sheet>
  );
}
