'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { Card } from '@school/ui/display';
import { MASTER_DATA_LINKS } from '@/lib/navigation';
import { PageHeader } from '@/components/page-header';

const GROUPS = ['Academic', 'Campus', 'People', 'Lists'] as const;
const GROUP_DESCRIPTIONS: Record<(typeof GROUPS)[number], string> = {
  Academic: 'Organization-wide academic configuration.',
  Campus: 'Structure configured separately for each campus.',
  People: 'Organizational structure for staff.',
  Lists: 'Configurable dropdown values used throughout the system.',
};

export default function MasterDataIndexPage() {
  return (
    <>
      <PageHeader
        title="Master data"
        description="Configure the building blocks every module relies on. Values here drive dropdowns across the system — nothing is hard-coded."
      />
      <div className="space-y-8">
        {GROUPS.map((group) => (
          <section key={group} aria-labelledby={`g-${group}`}>
            <div className="mb-3">
              <h2 id={`g-${group}`} className="text-sm font-semibold">
                {group}
              </h2>
              <p className="text-xs text-muted-foreground">{GROUP_DESCRIPTIONS[group]}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {MASTER_DATA_LINKS.filter((l) => l.group === group).map((l) => (
                <Link
                  key={l.key}
                  href={`/master-data/${l.key}`}
                  className="group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Card className="flex h-full items-start gap-4 p-4 transition group-hover:-translate-y-0.5 group-hover:border-primary/30 group-hover:shadow-md">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/12 to-violet/10 text-primary">
                      <l.icon className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{l.title}</p>
                      <p className="text-sm text-muted-foreground">{l.description}</p>
                    </div>
                    <ArrowUpRight className="size-4 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
