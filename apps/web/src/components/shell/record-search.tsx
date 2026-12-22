'use client';

import { useQueries } from '@tanstack/react-query';
import { BookOpen, IdCard, UserRound, type LucideIcon } from 'lucide-react';
import type { PermissionKey } from '@school/shared';
import { CommandGroup, CommandItem } from '@school/ui/command';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { useSession } from '@/lib/session';

interface Hit {
  id: string;
  label: string;
  hint: string;
  href: string;
}
interface Source {
  heading: string;
  path: string;
  permission: PermissionKey;
  icon: LucideIcon;
  hit: (r: Record<string, string>) => Hit;
}

/** Each source is an ordinary list endpoint, so results follow the same permissions and scope as its page. */
const SOURCES: readonly Source[] = [
  { heading: 'Students', path: '/students', permission: 'students:view', icon: UserRound, hit: (r) => ({ id: r.id!, label: `${r.firstName} ${r.lastName}`, hint: r.admissionNumber!, href: `/students/${r.id}` }) },
  { heading: 'Employees', path: '/employees', permission: 'employees:view', icon: IdCard, hit: (r) => ({ id: r.id!, label: `${r.firstName} ${r.lastName}`, hint: r.employeeNumber!, href: `/hr/employees/${r.id}` }) },
  { heading: 'Fee vouchers', path: '/fee-vouchers', permission: 'fees:view', icon: BookOpen, hit: (r) => ({ id: r.id!, label: r.number!, hint: r.period!, href: `/fees/vouchers/${r.id}` }) },
];

/** Records matching what is typed in the command palette. */
export function RecordSearch({ search, onSelect }: { search: string; onSelect: (href: string) => void }) {
  const { canAny } = useSession();
  const term = useDebounced(search, 300).trim();
  const sources = SOURCES.filter((s) => canAny(s.permission));
  const results = useQueries({
    queries: sources.map((s) => ({
      queryKey: ['record-search', s.path, term],
      queryFn: () => api.get<{ items: Record<string, string>[] }>(s.path, { search: term, pageSize: 5 }),
      enabled: term.length >= 2,
      staleTime: 30_000,
    })),
  });
  if (search.trim().length < 2) return null;
  return sources.map((s, i) => {
    const items = results[i]?.data?.items ?? [];
    if (!items.length) return null;
    return (
      <CommandGroup key={s.path} heading={s.heading} forceMount>
        {items.map(s.hit).map((h) => (
          <CommandItem key={h.id} value={`${s.path}/${h.id}`} forceMount onSelect={() => onSelect(h.href)}>
            <s.icon /> {h.label} <span className="ml-auto text-xs text-muted-foreground">{h.hint}</span>
          </CommandItem>
        ))}
      </CommandGroup>
    );
  });
}
