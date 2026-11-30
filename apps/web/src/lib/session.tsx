'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ALL_CAMPUSES, type PermissionKey } from '@school/shared';
import { setSelectedCampus } from './api';
import type { SessionData } from './types';

interface SessionContextValue extends SessionData {
  /** Selected campus id, or "all". */
  campusId: string;
  selectedCampus: SessionData['campuses'][number] | null;
  setCampus: (campusId: string) => void;
  /** Does the user hold the permission in the current campus context? */
  can: (permission: PermissionKey) => boolean;
  /** Does the user hold the permission anywhere? */
  canAny: (permission: PermissionKey) => boolean;
  fullName: string;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({
  session,
  initialCampusId,
  children,
}: {
  session: SessionData;
  initialCampusId: string;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const validInitial =
    initialCampusId === ALL_CAMPUSES || session.campuses.some((c) => c.id === initialCampusId)
      ? initialCampusId
      : session.campuses.length === 1
        ? session.campuses[0]!.id
        : ALL_CAMPUSES;
  const [campusId, setCampusId] = useState(validInitial);

  const setCampus = useCallback(
    (next: string) => {
      setSelectedCampus(next);
      setCampusId(next);
      // Every query is campus-scoped server-side; refetch everything in the new context.
      void queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const value = useMemo<SessionContextValue>(() => {
    const anywhere = new Set(session.permissions);
    const can = (p: PermissionKey) =>
      campusId === ALL_CAMPUSES
        ? anywhere.has(p)
        : (session.permissionsByCampus[campusId] ?? []).includes(p);
    return {
      ...session,
      campusId,
      selectedCampus: session.campuses.find((c) => c.id === campusId) ?? null,
      setCampus,
      can,
      canAny: (p) => anywhere.has(p),
      fullName: `${session.user.firstName} ${session.user.lastName}`,
    };
  }, [session, campusId, setCampus]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
