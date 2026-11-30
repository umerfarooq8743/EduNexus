'use client';

import { use } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@school/ui/display';
import { api } from '@/lib/api';
import type { RoleDetail } from '@/lib/types';
import { RoleEditor } from '@/features/roles/role-editor';

export default function RolePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, isLoading } = useQuery({
    queryKey: ['roles', id],
    queryFn: () => api.get<RoleDetail>(`/roles/${id}`),
  });
  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-[480px] w-full" />
      </div>
    );
  }
  return <RoleEditor role={data} />;
}
