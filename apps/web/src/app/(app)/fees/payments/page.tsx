'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from '@school/shared';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@school/ui/display';
import { Input, NativeSelect } from '@school/ui/form-controls';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { Money, studentName, todayLocal } from '@/features/fees/shared';
import type { CollectionReport, PaymentRow } from '@/features/fees/types';

function CollectionSummary({ from, to }: { from: string; to: string }) {
  const report = useQuery({ queryKey: ['fees', 'collections', from, to], queryFn: () => api.get<CollectionReport>('/fees/collections', { from, to }), enabled: !!from && !!to && to >= from });
  const r = report.data;
  if (!r) return null;
  return (
    <div className="mb-4 grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm text-muted-foreground">Net collected</CardTitle>
        </CardHeader>
        <CardContent>
          <Money value={r.total} className="text-2xl font-semibold" />
          <p className="text-xs text-muted-foreground">
            {r.receipts} receipt(s){r.reversals.count ? ` · ${r.reversals.count} reversal(s) of ` : ''}
            {r.reversals.count ? <Money value={r.reversals.amount} /> : null}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm text-muted-foreground">By method</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {r.byMethod.length === 0 && <p className="text-muted-foreground">—</p>}
          {r.byMethod.map((m) => (
            <div key={m.method} className="flex justify-between">
              <span>{PAYMENT_METHOD_LABELS[m.method]}</span>
              <Money value={m.amount} />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm text-muted-foreground">By cashier</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {r.byCashier.length === 0 && <p className="text-muted-foreground">—</p>}
          {r.byCashier.map((c) => (
            <div key={c.userId} className="flex justify-between">
              <span>{c.name}</span>
              <Money value={c.amount} />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export default function PaymentsPage() {
  const router = useRouter();
  const today = todayLocal();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [method, setMethod] = useState('');
  const columns = useMemo<AppColumnDef<PaymentRow>[]>(
    () => [
      { id: 'receiptNumber', header: 'Receipt', meta: { sortField: 'receiptNumber' }, cell: (c) => <span className="font-mono text-xs">{c.row.original.receiptNumber}</span> },
      { id: 'paidOn', header: 'Date', meta: { sortField: 'paidOn' }, cell: (c) => formatDate(c.row.original.paidOn) },
      {
        id: 'student',
        header: 'Student',
        cell: (c) => (
          <div>
            <p className="font-medium">{studentName(c.row.original.student)}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.student.admissionNumber} · voucher {c.row.original.voucher.number}
            </p>
          </div>
        ),
      },
      {
        id: 'method',
        header: 'Method',
        meta: { className: 'hidden md:table-cell' },
        cell: (c) => (
          <span>
            {PAYMENT_METHOD_LABELS[c.row.original.method]}
            {c.row.original.reference ? <span className="text-xs text-muted-foreground"> · {c.row.original.reference}</span> : null}
          </span>
        ),
      },
      { id: 'receivedBy', header: 'Received by', meta: { className: 'hidden lg:table-cell' }, cell: (c) => `${c.row.original.receivedBy.firstName} ${c.row.original.receivedBy.lastName}` },
      { id: 'amount', header: 'Amount', meta: { sortField: 'amount' }, cell: (c) => <Money value={c.row.original.amount} className={c.row.original.amount < 0 ? 'text-destructive' : 'font-medium'} /> },
      {
        id: 'state',
        header: '',
        cell: (c) =>
          c.row.original.reversalOf ? (
            <Badge variant="destructive">Reversal of {c.row.original.reversalOf.receiptNumber}</Badge>
          ) : c.row.original.reversal ? (
            <Badge variant="muted">Reversed</Badge>
          ) : null,
      },
    ],
    [],
  );
  return (
    <>
      <PageHeader title="Receipts" description="Every payment and reversal. Reversals are separate negative receipts; nothing is edited or deleted." />
      <CollectionSummary from={from} to={to} />
      <DataTable
        endpoint="/fee-payments"
        queryKey={['fees', 'payments']}
        columns={columns}
        params={{ from: from || undefined, to: to || undefined, method: method || undefined }}
        searchPlaceholder="Receipt, voucher, student name or admission number…"
        onRowClick={(r) => router.push(`/fees/vouchers/${r.voucher.id}`)}
        emptyTitle="No receipts"
        emptyDescription="Payments recorded against vouchers appear here."
        toolbar={
          <>
            <Input aria-label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            <Input aria-label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
            <NativeSelect aria-label="Method" value={method} onChange={(e) => setMethod(e.target.value)} className="w-40">
              <option value="">All methods</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
    </>
  );
}
