'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { PageHeader } from '@/components/page-header';
import { BooksTab } from '@/features/library/books';
import { LoansTab, RulesTab } from '@/features/library/loans';

export default function LibraryPage() {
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
