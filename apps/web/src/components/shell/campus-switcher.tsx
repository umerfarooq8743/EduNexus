'use client';

import { Building2, Check, ChevronsUpDown, Globe2 } from 'lucide-react';
import { ALL_CAMPUSES } from '@school/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@school/ui/overlays';
import { useSession } from '@/lib/session';

/** Switches the campus context; every API request carries it and is scoped server-side. */
export function CampusSwitcher() {
  const { campuses, campusId, selectedCampus, setCampus } = useSession();
  if (campuses.length === 0) return null;
  const label = selectedCampus ? selectedCampus.name : 'All campuses';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex h-9 min-w-0 max-w-[260px] items-center gap-2 rounded-lg border bg-card px-2.5 text-sm font-medium shadow-xs transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Campus: ${label}. Change campus`}
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          {selectedCampus ? <Building2 className="size-3.5" /> : <Globe2 className="size-3.5" />}
        </span>
        <span className="truncate">{label}</span>
        <ChevronsUpDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>Campus context</DropdownMenuLabel>
        {campuses.length > 1 && (
          <>
            <DropdownMenuItem onSelect={() => setCampus(ALL_CAMPUSES)}>
              <Globe2 />
              <span className="flex-1">All campuses</span>
              {campusId === ALL_CAMPUSES && <Check className="text-primary" />}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {campuses.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => setCampus(c.id)}>
            <Building2 />
            <span className="flex-1 truncate">{c.name}</span>
            <span className="text-xs text-muted-foreground">{c.code}</span>
            {campusId === c.id && <Check className="text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
