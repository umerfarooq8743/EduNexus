'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { Building2, LogOut, Monitor, Moon, Sun, UserCircle } from 'lucide-react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@school/ui/command';
import { Dialog, DialogContent, DialogTitle } from '@school/ui/overlays';
import { ALL_CAMPUSES } from '@school/shared';
import { api } from '@/lib/api';
import { MASTER_DATA_LINKS, NAV_SECTIONS } from '@/lib/navigation';
import { useSession } from '@/lib/session';
import { rankCommand } from '@/lib/command-filter';
import { RecordSearch } from './record-search';

/** Ctrl/⌘+K: jump to any page, switch campus, change theme or sign out. */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { setTheme } = useTheme();
  const { canAny, campuses, setCampus } = useSession();

  const [search, setSearch] = useState('');

  const change = (next: boolean) => {
    if (!next) setSearch('');
    onOpenChange(next);
  };
  const run = (fn: () => void) => {
    change(false);
    fn();
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent hideClose className="max-w-xl overflow-hidden p-0">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <Command loop filter={rankCommand}>
          <CommandInput placeholder="Type a page, a name or a number…" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>No matching pages.</CommandEmpty>
            {NAV_SECTIONS.map((section) => {
              const items = section.items.filter((i) => (!i.permission || canAny(i.permission)) && (!i.anyOf || i.anyOf.some((k) => canAny(k))));
              if (!items.length) return null;
              return (
                <CommandGroup key={section.title} heading={section.title}>
                  {items.map((item) => (
                    <CommandItem
                      key={item.href}
                      value={item.title}
                      keywords={item.keywords}
                      onSelect={() => run(() => router.push(item.href))}
                    >
                      <item.icon />
                      {item.title}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
            {canAny('master_data:view') && (
              <CommandGroup heading="Master data">
                {MASTER_DATA_LINKS.map((m) => (
                  <CommandItem
                    key={m.key}
                    value={m.title}
                    keywords={[m.description, 'master data']}
                    onSelect={() => run(() => router.push(`/master-data/${m.key}`))}
                  >
                    <m.icon />
                    {m.title}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {campuses.length > 1 && (
              <CommandGroup heading="Switch campus">
                <CommandItem
                  value="All campuses"
                  keywords={['campus', 'switch']}
                  onSelect={() => run(() => setCampus(ALL_CAMPUSES))}
                >
                  <Building2 /> All campuses
                </CommandItem>
                {campuses.map((c) => (
                  <CommandItem
                    key={c.id}
                    value={c.name}
                    keywords={['campus', 'switch', c.code]}
                    onSelect={() => run(() => setCampus(c.id))}
                  >
                    <Building2 /> {c.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <RecordSearch search={search} onSelect={(href) => run(() => router.push(href))} />
            <CommandSeparator />
            <CommandGroup heading="Preferences">
              <CommandItem
                value="Light theme"
                keywords={['appearance']}
                onSelect={() => run(() => setTheme('light'))}
              >
                <Sun /> Light theme
              </CommandItem>
              <CommandItem
                value="Dark theme"
                keywords={['appearance', 'night']}
                onSelect={() => run(() => setTheme('dark'))}
              >
                <Moon /> Dark theme
              </CommandItem>
              <CommandItem
                value="System theme"
                keywords={['appearance', 'auto']}
                onSelect={() => run(() => setTheme('system'))}
              >
                <Monitor /> System theme
              </CommandItem>
              <CommandItem
                value="My account"
                keywords={['profile', 'password', 'sessions', 'devices']}
                onSelect={() => run(() => router.push('/account'))}
              >
                <UserCircle /> My account
              </CommandItem>
              <CommandItem
                value="Sign out"
                keywords={['logout', 'log out']}
                onSelect={() =>
                  run(() => {
                    void api.post('/auth/logout').finally(() => {
                      router.replace('/login');
                      router.refresh();
                    });
                  })
                }
              >
                <LogOut /> Sign out
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
