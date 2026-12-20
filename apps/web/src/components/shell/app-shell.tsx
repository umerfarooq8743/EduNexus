'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronsLeft, GraduationCap, Menu, Search } from 'lucide-react';
import { Button } from '@school/ui/button';
import { Kbd } from '@school/ui/command';
import { Sheet, SheetContent, SheetTitle } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { setUnauthorizedHandler } from '@/lib/api';
import { NAV_SECTIONS } from '@/lib/navigation';
import { useSession } from '@/lib/session';
import { CampusSwitcher } from './campus-switcher';
import { CommandPalette } from './command-palette';
import { NotificationBell } from '@/features/notifications/bell';
import { ThemeToggle } from './theme-toggle';
import { UserMenu } from './user-menu';
import { Breadcrumbs } from './breadcrumbs';

const COLLAPSE_KEY = 'erp_sidebar_collapsed';

function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { canAny } = useSession();
  // Highlight only the most specific match, so /fees/vouchers doesn't also light up /fees.
  const activeHref = NAV_SECTIONS.flatMap((s) => s.items)
    .map((i) => i.href)
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
  return (
    <nav aria-label="Main navigation" className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {NAV_SECTIONS.map((section) => {
        const items = section.items.filter((i) => (!i.permission || canAny(i.permission)) && (!i.anyOf || i.anyOf.some((k) => canAny(k))));
        if (!items.length) return null;
        return (
          <div key={section.title} className="space-y-1">
            {!collapsed && (
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted/80">
                {section.title}
              </p>
            )}
            {items.map((item) => {
              const active = item.href === activeHref;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  title={collapsed ? item.title : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'group relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                    active && 'bg-sidebar-accent text-sidebar-accent-foreground',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-active"
                      className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-sidebar-primary"
                      transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                    />
                  )}
                  <item.icon
                    className={cn(
                      'size-[18px] shrink-0',
                      active
                        ? 'text-sidebar-primary'
                        : 'text-sidebar-muted group-hover:text-sidebar-accent-foreground',
                    )}
                  />
                  {!collapsed && <span className="truncate">{item.title}</span>}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

function Brand({ collapsed }: { collapsed: boolean }) {
  const { organization } = useSession();
  return (
    <Link
      href="/dashboard"
      className={cn('flex h-16 items-center gap-3 px-5', collapsed && 'justify-center px-0')}
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-violet shadow-lg shadow-violet/25">
        <GraduationCap className="size-[18px] text-white" />
      </div>
      {!collapsed && (
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">
            {organization?.name ?? 'Platform'}
          </p>
          <p className="text-[11px] text-sidebar-muted">EduNexus</p>
        </div>
      )}
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSE_KEY) === '1');
    setUnauthorizedHandler(() =>
      router.replace(`/login?next=${encodeURIComponent(location.pathname)}`),
    );
  }, [router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      return !c;
    });
  };

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>
      {/* Desktop sidebar */}
      <motion.aside
        animate={{ width: collapsed ? 72 : 260 }}
        transition={{ type: 'spring', stiffness: 400, damping: 40 }}
        className="sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex print:hidden"
      >
        <Brand collapsed={collapsed} />
        <SidebarNav collapsed={collapsed} />
        <div
          className={cn('border-t border-sidebar-border p-3', collapsed && 'flex justify-center')}
        >
          <button
            type="button"
            onClick={toggleCollapsed}
            className="flex h-9 w-full items-center gap-3 rounded-lg px-3 text-sm text-sidebar-muted transition hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <ChevronsLeft
              className={cn('size-4 transition-transform', collapsed && 'rotate-180')}
            />
            {!collapsed && 'Collapse'}
          </button>
        </div>
      </motion.aside>

      {/* Mobile sidebar */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="w-[280px] gap-0 overflow-hidden border-sidebar-border bg-sidebar p-0 text-sidebar-foreground sm:max-w-[280px]"
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Brand collapsed={false} />
          <SidebarNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 print:hidden items-center gap-3 border-b bg-background/80 px-4 backdrop-blur-xl sm:px-6">
          <Button
            variant="ghost"
            size="icon-sm"
            className="lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
          >
            <Menu />
          </Button>
          <CampusSwitcher />
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="ml-auto flex h-9 w-full max-w-xs items-center gap-2 rounded-lg border bg-card px-3 text-sm text-muted-foreground shadow-xs transition hover:border-ring/40 hover:text-foreground md:ml-4 md:mr-auto"
            aria-label="Search and run commands"
          >
            <Search className="size-4" />
            <span className="hidden sm:inline">Search or jump to…</span>
            <Kbd className="ml-auto hidden sm:inline-flex">Ctrl K</Kbd>
          </button>
          <div className="flex items-center gap-1">
            <NotificationBell />
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:p-0">
          <Breadcrumbs />
          <AnimatePresence mode="wait">
            <motion.div
              key={typeof window === 'undefined' ? 'ssr' : location.pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
