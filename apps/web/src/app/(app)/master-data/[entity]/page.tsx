'use client';

import { use } from 'react';
import { notFound } from 'next/navigation';
import { ENTITY_CONFIGS } from '@/features/master-data/config';
import { EntityPage } from '@/features/master-data/entity-page';

export default function MasterDataEntityPage({ params }: { params: Promise<{ entity: string }> }) {
  const { entity } = use(params);
  const config = ENTITY_CONFIGS[entity];
  if (!config) notFound();
  return <EntityPage key={config.key} config={config} />;
}
