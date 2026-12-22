'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { formatDate } from '@/lib/format';
import { Money, studentName } from '@/features/fees/shared';
import type { Refund } from '@/features/fees/types';
import { PayoutActionDialog, PayoutButtons, PayoutStatusCell, PayoutStatusFilter, type PayoutAction } from '@/features/finance/payouts';

export default function RefundsPage() {
  const [status, setStatus] = useState('');
  const [target, setTarget] = useState<{ payout: Refund; action: PayoutAction } | null>(null);
  const columns = useMemo<AppColumnDef<Refund>[]>(
    () => [
      {
        id: 'number',
        header: 'Refund',
        meta: { sortField: 'number' },
        cell: (c) => (
          <div>
            <p className="font-mono text-xs">{c.row.original.number}</p>
            <Link href={`/fees/vouchers/${c.row.original.voucher.id}`} className="text-xs text-primary hover:underline">
              {c.row.original.voucher.number}
            </Link>
          </div>
        ),
      },
      {
        id: 'student',
        header: 'Student',
        cell: (c) => (
          <div>
            <p className="font-medium">{studentName(c.row.original.student)}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.student.admissionNumber}</p>
          </div>
        ),
      },
      { id: 'amount', header: 'Amount', meta: { sortField: 'amount' }, cell: (c) => <Money value={c.row.original.amount} className="font-medium" /> },
      { id: 'reason', header: 'Reason', meta: { className: 'hidden md:table-cell max-w-xs' }, cell: (c) => <span className="line-clamp-2 text-sm">{c.row.original.reason}</span> },
      {
        id: 'requested',
        header: 'Requested',
        meta: { sortField: 'createdAt', className: 'hidden lg:table-cell' },
        cell: (c) => (
          <span className="text-sm">
            {studentName(c.row.original.requestedBy)} · {formatDate(c.row.original.createdAt)}
          </span>
        ),
      },
      { id: 'status', header: 'Status', cell: (c) => <PayoutStatusCell payout={c.row.original} /> },
      { id: 'actions', header: '', cell: (c) => <PayoutButtons payout={c.row.original} onAction={(action) => setTarget({ payout: c.row.original, action })} /> },
    ],
    [],
  );
  return (
    <>
      <PageHeader title="Refunds" description="Fee money returned to families. Request one from a paid voucher; someone else approves it before it is paid out." />
      <DataTable
        endpoint="/fee-refunds"
        queryKey={['fees', 'refunds']}
        columns={columns}
        params={{ status: status || undefined }}
        searchPlaceholder="Refund, voucher or student…"
        emptyTitle="No refunds"
        emptyDescription="Open a paid voucher and choose “Request refund”."
        toolbar={<PayoutStatusFilter value={status} onChange={setStatus} />}
      />
      <PayoutActionDialog noun="refund" endpoint="/fee-refunds" target={target} describe={target ? studentName(target.payout.student) : ''} onClose={() => setTarget(null)} />
    </>
  );
}
