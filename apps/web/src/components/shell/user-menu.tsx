'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut, ShieldCheck, UserCircle } from 'lucide-react';
import { Avatar, AvatarFallback } from '@school/ui/display';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@school/ui/overlays';
import { initials } from '@school/ui/lib/utils';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

export function UserMenu() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, roles, fullName } = useSession();

  const signOut = async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      queryClient.clear();
      router.replace('/login');
      router.refresh();
    }
  };

  const roleNames = [...new Set(roles.map((r) => r.roleName))];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="sr-only">Account menu for {fullName}</span>
        <Avatar className="size-8 ring-2 ring-background">
          <AvatarFallback>{initials(user.firstName, user.lastName)}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5 py-2 text-foreground">
          <span className="text-sm font-semibold">{fullName}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        {roleNames.length > 0 && (
          <div className="flex flex-wrap gap-1 px-2 pb-2">
            {roleNames.slice(0, 3).map((r) => (
              <span
                key={r}
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
              >
                <ShieldCheck className="size-3" />
                {r}
              </span>
            ))}
          </div>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/account">
            <UserCircle /> My account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
