'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import type { StatementSection } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, Skeleton, Table, TableBody, TableCell, TableRow } from '@school/ui/display';
import { Input, Label } from '@school/ui/form-controls';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { Money, monthOf, todayLocal } from '@/features/fees/shared';
import type { BalanceSheetData, IncomeStatementData } from '@/features/fees/types';

function TotalRow({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <TableRow className={strong ? 'border-t-2 text-base font-semibold' : 'font-semibold'}>
      <TableCell className="whitespace-normal">{label}</TableCell>
      <TableCell className="text-right">
        <Money value={value} className={value < 0 ? 'text-destructive' : ''} />
      </TableCell>
    </TableRow>
  );
}

function SectionRows({ title, section, total }: { title: string; section: StatementSection; total: string }) {
  return (
    <>
      <TableRow className="bg-muted/40">
        <TableCell colSpan={2} className="font-semibold">
          {title}
        </TableCell>
      </TableRow>
      {section.lines.length === 0 && (
        <TableRow>
          <TableCell colSpan={2} className="text-muted-foreground">
            Nothing posted.
          </TableCell>
        </TableRow>
      )}
      {section.lines.map((l) => (
        <TableRow key={l.account.id}>
          <TableCell className="whitespace-normal pl-6">
            <span className="font-mono text-xs text-muted-foreground">{l.account.code}</span> {l.account.name}
          </TableCell>
          <TableCell className="text-right">
            <Money value={l.amount} />
          </TableCell>
        </TableRow>
      ))}
      <TotalRow label={total} value={section.total} />
    </>
  );
}

function PrintHeading({ title, period }: { title: string; period: string }) {
  const { organization, campuses, campusId } = useSession();
  const campus = campuses.find((c) => c.id === campusId)?.name ?? 'All campuses you can access';
  return (
    <div className="border-b p-4 text-center">
      <p className="hidden font-semibold print:block">{organization?.name}</p>
      <p className="font-semibold">{title}</p>
      <p className="text-sm text-muted-foreground">
        {period} · {campus}
      </p>
    </div>
  );
}

const PrintButton = () => (
  <Button variant="outline" size="sm" onClick={() => window.print()}>
    <Printer /> Print
  </Button>
);

export function IncomeStatementTab() {
  const { campusId } = useSession();
  const [range, setRange] = useState({ from: `${monthOf()}-01`, to: todayLocal() });
  const valid = !!range.from && !!range.to && range.from <= range.to;
  const q = useQuery({ queryKey: ['finance', 'income-statement', campusId, range], queryFn: () => api.get<IncomeStatementData>('/finance/income-statement', range), enabled: valid });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Label htmlFor="pl-from">From</Label>
        <Input id="pl-from" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="w-44" />
        <Label htmlFor="pl-to">To</Label>
        <Input id="pl-to" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="w-44" />
        <PrintButton />
      </div>
      {!valid && <Alert variant="warning">Choose a start date on or before the end date.</Alert>}
      {q.isLoading && <Skeleton className="h-64" />}
      {q.error && <Alert variant="destructive">{q.error.message}</Alert>}
      {valid && q.data && (
        <Card className="print:shadow-none">
          <CardContent className="p-0">
            <PrintHeading title="Profit and loss" period={`${formatDate(q.data.from)} – ${formatDate(q.data.to)}`} />
            <Table>
              <TableBody>
                <SectionRows title="Income" section={q.data.income} total="Total income" />
                <SectionRows title="Expenses" section={q.data.expenses} total="Total expenses" />
                <TotalRow label={q.data.net < 0 ? 'Net loss' : 'Net surplus'} value={q.data.net} strong />
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function BalanceSheetTab() {
  const { campusId } = useSession();
  const [asOf, setAsOf] = useState(todayLocal());
  const q = useQuery({ queryKey: ['finance', 'balance-sheet', campusId, asOf], queryFn: () => api.get<BalanceSheetData>('/finance/balance-sheet', { asOf }), enabled: !!asOf });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Label htmlFor="bs-asof">As of</Label>
        <Input id="bs-asof" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-44" />
        {q.data && <Badge variant={q.data.balanced ? 'success' : 'destructive'}>{q.data.balanced ? 'Balanced' : 'Not balanced'}</Badge>}
        <PrintButton />
      </div>
      {q.isLoading && <Skeleton className="h-64" />}
      {q.error && <Alert variant="destructive">{q.error.message}</Alert>}
      {q.data && (
        <Card className="print:shadow-none">
          <CardContent className="p-0">
            <PrintHeading title="Balance sheet" period={`As of ${formatDate(q.data.asOf)}`} />
            <Table>
              <TableBody>
                <SectionRows title="Assets" section={q.data.assets} total="Total assets" />
                <SectionRows title="Liabilities" section={q.data.liabilities} total="Total liabilities" />
                <SectionRows title="Equity" section={q.data.equity} total="Total equity" />
                <TotalRow label={q.data.accumulatedSurplus < 0 ? 'Loss not yet closed' : 'Surplus not yet closed'} value={q.data.accumulatedSurplus} />
                <TotalRow label="Total liabilities, equity and surplus" value={q.data.totalLiabilitiesAndEquity} strong />
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
