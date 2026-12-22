'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { MASTER_DATA_LINKS, NAV_SECTIONS } from '@/lib/navigation';

const LABELS: Record<string, string> = Object.fromEntries([
  ...NAV_SECTIONS.flatMap((s) =>
    s.items.map((i) => [i.href.split('/').filter(Boolean).pop()!, i.title] as const),
  ),
  ...MASTER_DATA_LINKS.map((m) => [m.key, m.title] as const),
  ['settings', 'Settings'],
  ['account', 'My account'],
  ['new', 'New'],
]);

const UUID = /^[0-9a-f-]{36}$/i;

export function Breadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  return (
    <nav aria-label="Breadcrumb" className="mb-4 print:hidden">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {segments.map((seg, i) => {
          const href = `/${segments.slice(0, i + 1).join('/')}`;
          const last = i === segments.length - 1;
          const label = UUID.test(seg) ? 'Details' : (LABELS[seg] ?? seg.replace(/-/g, ' '));
          return (
            <li key={href} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3.5" aria-hidden />}
              {last ? (
                <span
                  aria-current="page"
                  className="font-medium text-foreground first-letter:uppercase"
                >
                  {label}
                </span>
              ) : (
                <Link
                  href={href}
                  className="transition hover:text-foreground first-letter:uppercase"
                >
                  {label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
