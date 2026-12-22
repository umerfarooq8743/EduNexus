'use client';

import { periodLabel } from '@school/shared';
import { Card, CardContent, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { formatDate } from '@/lib/format';
import { Money, VoucherStatusBadge, studentName, useMoney } from './shared';
import type { VoucherPrint } from './types';

/** The printable voucher, on its own page or as one of many. */
export function VoucherCard({ voucher: v, className = '' }: { voucher: VoucherPrint; className?: string }) {
  const money = useMoney();
  const address = Object.values(v.campus.address ?? {}).filter(Boolean).join(', ');
  return (
    <Card className={`print:shadow-none ${className}`}>
      <CardContent className="space-y-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <div>
            <p className="text-lg font-semibold">{v.organization?.name}</p>
            <p className="text-sm text-muted-foreground">{v.campus.name}</p>
            {address && <p className="text-xs text-muted-foreground">{address}</p>}
            {v.campus.phone && <p className="text-xs text-muted-foreground">{v.campus.phone}</p>}
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Fee voucher</p>
            <p className="font-mono text-lg font-semibold">{v.number}</p>
            <VoucherStatusBadge status={v.status} overdue={v.overdue} />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3 print:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Student</dt>
            <dd className="font-medium">{studentName(v.student)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Admission no.</dt>
            <dd className="font-medium">{v.student.admissionNumber}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Class</dt>
            <dd className="font-medium">
              {v.schoolClass.name} – {v.section.name}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Month</dt>
            <dd className="font-medium">{periodLabel(v.period)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Issued</dt>
            <dd className="font-medium">{formatDate(v.issueDate)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Due by</dt>
            <dd className="font-medium">{formatDate(v.dueDate)}</dd>
          </div>
        </dl>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fee</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">Concession</TableHead>
              <TableHead className="text-right">Payable</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {v.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell>{l.description}</TableCell>
                <TableCell className="text-right">
                  <Money value={l.amount} />
                </TableCell>
                <TableCell className="text-right">{l.concession ? <Money value={-l.concession} /> : '—'}</TableCell>
                <TableCell className="text-right font-medium">
                  <Money value={l.net} />
                </TableCell>
              </TableRow>
            ))}
            {v.fineAmount > 0 && (
              <TableRow>
                <TableCell>Late fee</TableCell>
                <TableCell className="text-right">
                  <Money value={v.fineAmount} />
                </TableCell>
                <TableCell className="text-right">—</TableCell>
                <TableCell className="text-right font-medium">
                  <Money value={v.fineAmount} />
                </TableCell>
              </TableRow>
            )}
            <TableRow className="font-semibold">
              <TableCell>Total</TableCell>
              <TableCell className="text-right">
                <Money value={v.grossAmount + v.fineAmount} />
              </TableCell>
              <TableCell className="text-right">{v.concessionAmount ? <Money value={-v.concessionAmount} /> : '—'}</TableCell>
              <TableCell className="text-right">
                <Money value={v.netAmount + v.fineAmount} />
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <div className="flex flex-wrap justify-end gap-x-8 gap-y-1 text-sm">
          <span>
            Paid <Money value={v.paidAmount} className="font-medium" />
          </span>
          <span>
            Balance <Money value={v.balance} className="font-semibold" />
          </span>
        </div>
        {v.lateFee > 0 && v.fineAmount === 0 && v.status !== 'CANCELLED' && (
          <p className="text-xs text-muted-foreground">A late fee of {money(v.lateFee)} applies if paid after {formatDate(v.dueDate)}.</p>
        )}
      </CardContent>
    </Card>
  );
}
