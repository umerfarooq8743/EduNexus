'use client';

import { PageHeader } from '@/components/page-header';
import { DocumentsTable } from '@/features/documents/documents-table';

export default function DocumentsPage() {
  return (
    <>
      <PageHeader title="Documents" description="Private files of the campus, its students and its staff. Downloads are recorded in the audit log." />
      <DocumentsTable />
    </>
  );
}
