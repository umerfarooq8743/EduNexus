'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, NotebookPen, Plus, Trash2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { JOURNAL_SOURCE_LABELS, LEDGER_ACCOUNT_TYPES, LEDGER_ACCOUNT_TYPE_LABELS, journalProblem, type LedgerAccountType } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { Money, todayLocal } from '@/features/fees/shared';
import { ClosingTab } from '@/features/finance/closing';
import { BalanceSheetTab, IncomeStatementTab } from '@/features/finance/statements';
import { DepreciationRuns } from '@/features/inventory/depreciation-posting';
import type { JournalEntry, LedgerAccount, TrialBalance } from '@/features/fees/types';

const useAccounts = () => useQuery({ queryKey: ['finance', 'accounts'], queryFn: () => api.get<{ items: LedgerAccount[] }>('/finance/accounts') });

function AccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const [v, setV] = useState({ code: '', name: '', type: 'EXPENSE' as LedgerAccountType, description: '' });
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New account</DialogTitle>
          <DialogDescription>Add an account to the chart of accounts. The type can&apos;t be changed later.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="ac-code">Code</Label>
            <Input id="ac-code" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} placeholder="5200" />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ac-name">Name</Label>
            <Input id="ac-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-3">
            <Label htmlFor="ac-type">Type</Label>
            <NativeSelect id="ac-type" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as LedgerAccountType })}>
              {LEDGER_ACCOUNT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {LEDGER_ACCOUNT_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!v.code || !v.name.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post('/finance/accounts', { ...v, description: v.description || null });
                toast.success('Account added');
                await queryClient.invalidateQueries({ queryKey: ['finance'] });
                setV({ code: '', name: '', type: 'EXPENSE', description: '' });
                onOpenChange(false);
              } catch (e) {
                toast.error(errorText(e, 'Could not add the account.'));
              } finally {
                setBusy(false);
              }
            }}
          >
            Add account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type LineDraft = { accountId: string; debit: string; credit: string; note: string };
const emptyLine = (): LineDraft => ({ accountId: '', debit: '', credit: '', note: '' });

function JournalDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const accounts = useAccounts();
  const { allowed, preferred } = useCampusesWith('finance:create');
  const [v, setV] = useState({ campusId: preferred, entryDate: todayLocal(), memo: '', lines: [emptyLine(), emptyLine()] });
  const [busy, setBusy] = useState(false);
  const active = (accounts.data?.items ?? []).filter((a) => a.isActive);
  const lines = v.lines.filter((l) => l.accountId).map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, note: l.note || null }));
  const problem = journalProblem(lines);
  const dr = lines.reduce((t, l) => t + l.debit, 0);
  const cr = lines.reduce((t, l) => t + l.credit, 0);
  const setLine = (i: number, patch: Partial<LineDraft>) => setV({ ...v, lines: v.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Manual journal</DialogTitle>
          <DialogDescription>For opening balances and adjustments. Debits must equal credits. Posted journals can only be reversed, never edited.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          {allowed.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="jn-campus">Campus</Label>
              <NativeSelect id="jn-campus" value={v.campusId} onChange={(e) => setV({ ...v, campusId: e.target.value })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="jn-date">Date</Label>
            <Input id="jn-date" type="date" value={v.entryDate} onChange={(e) => setV({ ...v, entryDate: e.target.value })} />
          </div>
          <div className="grid gap-1.5 sm:col-span-3">
            <Label htmlFor="jn-memo">Description</Label>
            <Input id="jn-memo" value={v.memo} onChange={(e) => setV({ ...v, memo: e.target.value })} />
          </div>
        </div>
        <div className="space-y-2">
          {v.lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_7rem_7rem_auto] items-center gap-2">
              <NativeSelect aria-label={`Account for line ${i + 1}`} value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })}>
                <option value="">Choose an account</option>
                {active.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </NativeSelect>
              <Input aria-label={`Debit for line ${i + 1}`} inputMode="decimal" placeholder="Debit" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />
              <Input aria-label={`Credit for line ${i + 1}`} inputMode="decimal" placeholder="Credit" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />
              <Button size="icon-sm" variant="ghost" aria-label={`Remove line ${i + 1}`} disabled={v.lines.length <= 2} onClick={() => setV({ ...v, lines: v.lines.filter((_, j) => j !== i) })}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between text-sm">
            <Button size="sm" variant="ghost" onClick={() => setV({ ...v, lines: [...v.lines, emptyLine()] })}>
              <Plus /> Add line
            </Button>
            <span className={problem ? 'text-destructive' : 'text-muted-foreground'}>
              Debits <Money value={dr} /> · Credits <Money value={cr} />
            </span>
          </div>
          {problem && lines.length >= 2 && <p className="text-sm text-destructive">{problem}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!!problem || !v.memo.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await api.post<{ number: string }>('/finance/journals', { campusId: v.campusId || null, entryDate: v.entryDate, memo: v.memo, lines });
                toast.success(`Journal ${res.number} posted`);
                await queryClient.invalidateQueries({ queryKey: ['finance'] });
                setV({ campusId: preferred, entryDate: todayLocal(), memo: '', lines: [emptyLine(), emptyLine()] });
                onOpenChange(false);
              } catch (e) {
                toast.error(errorText(e, 'Could not post the journal.'));
              } finally {
                setBusy(false);
              }
            }}
          >
            Post journal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReverseDialog({ entry, onClose }: { entry: JournalEntry | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={entry !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Reverse journal {entry?.number}?</DialogTitle>
          <DialogDescription>A new journal with the debits and credits swapped is posted today. The original stays on record.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="rv-reason">Reason</Label>
          <Textarea id="rv-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button
            variant="destructive"
            loading={busy}
            disabled={reason.trim().length < 5}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post(`/finance/journals/${entry!.id}/reverse`, { reason: reason.trim(), entryDate: todayLocal() });
                toast.success('Journal reversed');
                await queryClient.invalidateQueries({ queryKey: ['finance'] });
                setReason('');
                onClose();
              } catch (e) {
                toast.error(errorText(e, 'Could not reverse the journal.'));
              } finally {
                setBusy(false);
              }
            }}
          >
            Reverse
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AccountsTab() {
  const accounts = useAccounts();
  if (accounts.isLoading) return <Skeleton className="h-64" />;
  if (accounts.error) return <Alert variant="destructive">{accounts.error.message}</Alert>;
  return (
    <Card>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Debits</TableHead>
              <TableHead className="text-right">Credits</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.data!.items.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="font-mono text-xs">{a.code}</TableCell>
                <TableCell>
                  <span className="font-medium">{a.name}</span> {a.isSystem && <Badge variant="muted">System</Badge>} {!a.isActive && <Badge variant="muted">Inactive</Badge>}
                </TableCell>
                <TableCell>{LEDGER_ACCOUNT_TYPE_LABELS[a.type]}</TableCell>
                <TableCell className="text-right">
                  <Money value={a.debit} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={a.credit} />
                </TableCell>
                <TableCell className="text-right font-medium">
                  <Money value={a.balance} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function TrialBalanceTab() {
  const [asOf, setAsOf] = useState(todayLocal());
  const tb = useQuery({ queryKey: ['finance', 'trial-balance', asOf], queryFn: () => api.get<TrialBalance>('/finance/trial-balance', { asOf }), enabled: !!asOf });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor="tb-asof">As of</Label>
        <Input id="tb-asof" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-44" />
        {tb.data && (tb.data.balanced ? <Badge variant="success"><CheckCircle2 /> Balanced</Badge> : <Badge variant="destructive">Not balanced</Badge>)}
      </div>
      {tb.isLoading ? (
        <Skeleton className="h-64" />
      ) : tb.data ? (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead className="text-right">Debit</TableHead>
                  <TableHead className="text-right">Credit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tb.data.rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={3} className="py-8 text-center text-muted-foreground">
                      Nothing posted yet.
                    </TableCell>
                  </TableRow>
                )}
                {tb.data.rows.map((r) => (
                  <TableRow key={r.account.id}>
                    <TableCell>
                      <span className="font-mono text-xs text-muted-foreground">{r.account.code}</span> {r.account.name}
                    </TableCell>
                    <TableCell className="text-right">{r.debit ? <Money value={r.debit} /> : ''}</TableCell>
                    <TableCell className="text-right">{r.credit ? <Money value={r.credit} /> : ''}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-semibold">
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right">
                    <Money value={tb.data.totalDebit} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={tb.data.totalCredit} />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export default function AccountingPage() {
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get('tab') ?? 'journals';
  const { canAny } = useSession();
  const [accountOpen, setAccountOpen] = useState(false);
  const [journalOpen, setJournalOpen] = useState(false);
  const [reversing, setReversing] = useState<JournalEntry | null>(null);
  const canReverse = canAny('finance:approve');
  const columns = useMemo<AppColumnDef<JournalEntry>[]>(
    () => [
      { id: 'number', header: 'Journal', meta: { sortField: 'number' }, cell: (c) => <span className="font-mono text-xs">{c.row.original.number}</span> },
      { id: 'entryDate', header: 'Date', meta: { sortField: 'entryDate' }, cell: (c) => formatDate(c.row.original.entryDate) },
      {
        id: 'memo',
        header: 'Description',
        cell: (c) => (
          <div className="space-y-1">
            <p className="text-sm">{c.row.original.memo}</p>
            <p className="text-xs text-muted-foreground">
              {JOURNAL_SOURCE_LABELS[c.row.original.source]}
              {c.row.original.campus ? ` · ${c.row.original.campus.name}` : ''}
              {c.row.original.reversal ? ` · reversed by ${c.row.original.reversal.number}` : ''}
            </p>
            <ul className="text-xs text-muted-foreground">
              {c.row.original.lines.map((l) => (
                <li key={l.id} className={l.credit ? 'pl-6' : ''}>
                  {l.account.code} {l.account.name} · {l.debit ? `Dr ${l.debit.toFixed(2)}` : `Cr ${l.credit.toFixed(2)}`}
                </li>
              ))}
            </ul>
          </div>
        ),
      },
      { id: 'total', header: 'Amount', cell: (c) => <Money value={c.row.original.total} className="font-medium" /> },
      {
        id: 'actions',
        header: '',
        cell: (c) =>
          canReverse &&
          c.row.original.source === 'MANUAL' &&
          !c.row.original.reversal && (
            <Button size="sm" variant="ghost" onClick={() => setReversing(c.row.original)}>
              <Undo2 /> Reverse
            </Button>
          ),
      },
    ],
    [canReverse],
  );
  return (
    <>
      <PageHeader
        title="Accounting"
        description="Double-entry books. Fees, refunds, expenses and payroll post here automatically."
        className="print:hidden"
        actions={
          <div className="flex gap-2">
            {canAny('finance:configure') && (
              <Button variant="outline" onClick={() => setAccountOpen(true)}>
                <Plus /> New account
              </Button>
            )}
            {canAny('finance:create') && (
              <Button onClick={() => setJournalOpen(true)}>
                <NotebookPen /> Manual journal
              </Button>
            )}
          </div>
        }
      />
      <Tabs value={tab} onValueChange={(t) => router.replace(`/finance?tab=${t}`)}>
        <TabsList className="h-auto flex-wrap print:hidden">
          <TabsTrigger value="journals">Journals</TabsTrigger>
          <TabsTrigger value="accounts">Chart of accounts</TabsTrigger>
          <TabsTrigger value="trial-balance">Trial balance</TabsTrigger>
          <TabsTrigger value="profit-loss">Profit and loss</TabsTrigger>
          <TabsTrigger value="balance-sheet">Balance sheet</TabsTrigger>
          <TabsTrigger value="depreciation">Asset depreciation</TabsTrigger>
          <TabsTrigger value="closing">Year end</TabsTrigger>
        </TabsList>
        <TabsContent value="journals" className="mt-4">
          <DataTable endpoint="/finance/journals" queryKey={['finance', 'journals']} columns={columns} searchPlaceholder="Journal number or description…" emptyTitle="No journals yet" emptyDescription="Postings appear when vouchers are issued and payments recorded." />
        </TabsContent>
        <TabsContent value="accounts" className="mt-4">
          <AccountsTab />
        </TabsContent>
        <TabsContent value="trial-balance" className="mt-4">
          <TrialBalanceTab />
        </TabsContent>
        <TabsContent value="profit-loss" className="mt-4">
          <IncomeStatementTab />
        </TabsContent>
        <TabsContent value="balance-sheet" className="mt-4">
          <BalanceSheetTab />
        </TabsContent>
        {/* Finance staff post depreciation from here; the asset register itself stays behind inventory:view. */}
        <TabsContent value="depreciation" className="mt-4">
          <DepreciationRuns />
        </TabsContent>
        <TabsContent value="closing" className="mt-4">
          <ClosingTab />
        </TabsContent>
      </Tabs>
      <AccountDialog open={accountOpen} onOpenChange={setAccountOpen} />
      <JournalDialog open={journalOpen} onOpenChange={setJournalOpen} />
      <ReverseDialog entry={reversing} onClose={() => setReversing(null)} />
    </>
  );
}
