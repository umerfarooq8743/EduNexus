'use client';

import { useQuery } from '@tanstack/react-query';
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { PageHeader } from '@/components/page-header';
import { BooksTab } from '@/features/library/books';
import { LoansTab, RulesTab } from '@/features/library/loans';
import { StudentLibrary, type MyLibrary } from '@/features/library/my-loans';
import { api } from '@/lib/api';

export default function LibraryPage() {
  const my = useQuery({ queryKey: ['library', 'my-loans'], queryFn: () => api.get<MyLibrary>('/library/my-loans') });
  if (my.isLoading) return <Skeleton className="h-96" />;
  if (my.data?.student) return <StudentLibrary data={my.data} />;
  return (
    <>
      <PageHeader title="Library" description="Books, lending, returns and fines." />
      <Tabs defaultValue="loans">
        <TabsList>
          <TabsTrigger value="loans">Issue and return</TabsTrigger>
          <TabsTrigger value="books">Books</TabsTrigger>
          <TabsTrigger value="rules">Rules</TabsTrigger>
        </TabsList>
        <TabsContent value="loans">
          <LoansTab />
        </TabsContent>
        <TabsContent value="books">
          <BooksTab />
        </TabsContent>
        <TabsContent value="rules">
          <RulesTab />
        </TabsContent>
      </Tabs>
    </>
  );
}
