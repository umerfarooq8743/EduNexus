'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Download, FileSpreadsheet, Play, Save, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { REPORT_FORMATS, REPORT_FORMAT_LABELS, REPORT_FREQUENCY_LABELS, type ReportColumn, type ReportDataset, type ReportFilter, type ReportFormat } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, downloadFile, errorText, type Paginated } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState, PageHeader } from '@/components/page-header';
import { useMoney } from '@/features/fees/shared';
import { ScheduleDialog, type ReportSchedule } from '@/features/reports/schedule';
import { useAcademicOptions } from '@/features/students/shared';

const SHOWN = 200;

interface Definition {
  dataset: string;
  columns: string[];
  filters: Record<string, string>;
  sortBy: string | null;
  sortOrder: 'asc' | 'desc';
}
interface SavedReport extends Definition {
  id: string;
  name: string;
  description: string | null;
  datasetLabel: string;
  isShared: boolean;
  isMine: boolean;
  canEdit: boolean;
  canDelete: boolean;
  createdBy: { firstName: string; lastName: string };
}
interface ReportResult {
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  total: number;
  truncated: boolean;
}

const starting = (d: ReportDataset): Definition => ({ dataset: d.key, columns: d.columns.slice(0, 6).map((c) => c.key), filters: {}, sortBy: null, sortOrder: 'asc' });

function FilterField({ filter, value, onChange }: { filter: ReportFilter; value: string; onChange: (v: string) => void }) {
  const options = useAcademicOptions(filter.type === 'section');
  const id = `rf-${filter.key}`;
  const classes = new Map((options.data?.classes ?? []).map((c) => [c.id, c.name]));
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {filter.label}
        {filter.required ? '' : ' (optional)'}
      </Label>
      {filter.type === 'select' || filter.type === 'section' ? (
        <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">All</option>
          {filter.type === 'select'
            ? filter.options?.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))
            : (options.data?.sections ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {classes.get(s.classId)} – {s.name}
                </option>
              ))}
        </NativeSelect>
      ) : (
        <Input id={id} type={filter.type} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

/** Save a new report, or update the one that is open when it belongs to the user. */
function SaveDialog({ definition, open: current, onClose, onSaved }: { definition: Definition; open: SavedReport | null; onClose: () => void; onSaved: (r: SavedReport) => void }) {
  const [v, setV] = useState({ name: current?.name ?? '', description: current?.description ?? '', isShared: current?.isShared ?? false });
  const [busy, setBusy] = useState(false);
  const save = async (asNew: boolean) => {
    setBusy(true);
    try {
      const details = { name: v.name.trim(), description: v.description.trim() || null, isShared: v.isShared };
      const { dataset, ...shape } = definition;
      const saved = asNew ? await api.post<SavedReport>('/reports', { ...details, dataset, ...shape }) : await api.patch<SavedReport>(`/reports/${current!.id}`, { ...details, ...shape });
      toast.success(`Report “${saved.name}” saved`);
      onSaved(saved);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the report.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{current ? 'Update this report' : 'Save this report'}</DialogTitle>
          <DialogDescription>The columns, filters and sorting are saved. The data is always read fresh.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="rp-name">Name</Label>
            <Input id="rp-name" value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="rp-description">Description (optional)</Label>
            <Textarea id="rp-description" rows={2} maxLength={500} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox id="rp-shared" checked={v.isShared} onCheckedChange={(c) => setV({ ...v, isShared: c === true })} />
            <div>
              <Label htmlFor="rp-shared">Share with colleagues</Label>
              <p className="text-xs text-muted-foreground">They see only the records they already have access to.</p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {current && (
            <Button variant="outline" onClick={() => save(true)} disabled={busy || !v.name.trim() || v.name.trim() === current.name}>
              Save as new
            </Button>
          )}
          <Button onClick={() => save(!current)} loading={busy} disabled={!v.name.trim()}>
            Save report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ReportsPage() {
  const { canAny } = useSession();
  const queryClient = useQueryClient();
  const money = useMoney();
  const datasets = useQuery({ queryKey: ['reports', 'datasets'], queryFn: () => api.get<ReportDataset[]>('/reports/datasets') });
  const saved = useQuery({ queryKey: ['reports', 'saved'], queryFn: () => api.get<Paginated<SavedReport>>('/reports', { pageSize: 100 }) });
  const [chosen, setChosen] = useState<Definition | null>(null);
  const [open, setOpen] = useState<SavedReport | null>(null);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [busy, setBusy] = useState<'run' | ReportFormat | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<SavedReport | null>(null);
  const [scheduling, setScheduling] = useState<SavedReport | null>(null);
  const canSchedule = canAny('reports:export');
  const schedules = useQuery({ queryKey: ['reports', 'schedules'], queryFn: () => api.get<{ emailReady: boolean; items: ReportSchedule[] }>('/reports/schedules'), enabled: canSchedule });
  const scheduleOf = (id: string) => schedules.data?.items.find((s) => s.reportId === id) ?? null;

  if (datasets.isLoading) return <Skeleton className="h-96" />;
  if (datasets.error) return <Alert variant="destructive">{datasets.error.message}</Alert>;
  const available = datasets.data ?? [];
  const header = <PageHeader title="Reports" description="Choose the data, columns and filters, then run, export or save the report. You only ever see records you have access to." />;
  if (!available.length) {
    return (
      <>
        {header}
        <EmptyState icon={FileSpreadsheet} title="Nothing to report on" description="Your role doesn’t include any of the data that reports use at this campus." />
      </>
    );
  }
  const definition = chosen ?? starting(available[0]!);
  const dataset = available.find((d) => d.key === definition.dataset) ?? available[0]!;
  const missing = dataset.filters.filter((f) => f.required && !definition.filters[f.key]);
  const ready = definition.columns.length > 0 && missing.length === 0;
  const change = (patch: Partial<Definition>) => {
    setChosen({ ...definition, ...patch });
    setResult(null);
  };
  const toggle = (key: string, on: boolean) =>
    // Keep the dataset's own column order.
    change({ columns: dataset.columns.map((c) => c.key).filter((k) => (k === key ? on : definition.columns.includes(k))) });
  const run = async (d: Definition) => {
    setBusy('run');
    try {
      setResult(await api.post<ReportResult>('/reports/run', d));
    } catch (e) {
      setResult(null);
      toast.error(errorText(e, 'Could not run the report.'));
    } finally {
      setBusy(null);
    }
  };
  const exportAs = async (format: ReportFormat) => {
    setBusy(format);
    try {
      await downloadFile('/reports/export', { ...definition, format }, `${dataset.key}.${format.toLowerCase()}`);
      toast.success(`${REPORT_FORMAT_LABELS[format]} file downloaded`);
    } catch (e) {
      toast.error(errorText(e, 'Could not export the report.'));
    } finally {
      setBusy(null);
    }
  };
  const openSaved = (r: SavedReport) => {
    const d: Definition = { dataset: r.dataset, columns: r.columns, filters: r.filters, sortBy: r.sortBy, sortOrder: r.sortOrder };
    setOpen(r);
    setChosen(d);
    void run(d);
  };
  const show = (column: ReportColumn, value: string | number | null) => {
    if (value === null || value === '') return '—';
    if (column.type === 'money') return money(Number(value));
    if (column.type === 'percent') return `${value}%`;
    if (column.type === 'date') return formatDate(String(value));
    return String(value);
  };
  const isNumeric = (c: ReportColumn) => c.type === 'number' || c.type === 'money' || c.type === 'percent';

  return (
    <>
      {header}
      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Saved reports</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {saved.isLoading && <Skeleton className="h-16" />}
            {saved.data?.items.length === 0 && <p className="text-sm text-muted-foreground">Reports you save, and those colleagues share, appear here.</p>}
            {(saved.data?.items ?? []).map((r) => (
              <div key={r.id} className={`flex items-center gap-1 rounded-md ${open?.id === r.id ? 'bg-accent' : ''}`}>
                <button type="button" className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => openSaved(r)}>
                  <span className="block truncate font-medium">{r.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {r.datasetLabel}
                    {r.isMine ? '' : ` · ${r.createdBy.firstName} ${r.createdBy.lastName}`}
                  </span>
                </button>
                {canSchedule && (
                  <Button size="icon-sm" variant="ghost" aria-label={`Email ${r.name} on a schedule`} title={scheduleOf(r.id) ? `Emailed: ${REPORT_FREQUENCY_LABELS[scheduleOf(r.id)!.frequency].toLowerCase()}` : 'Email on a schedule'} onClick={() => setScheduling(r)}>
                    <CalendarClock className={scheduleOf(r.id) ? 'text-primary' : 'text-muted-foreground'} />
                  </Button>
                )}
                {r.isShared && <Users className="size-4 shrink-0 text-muted-foreground" aria-label="Shared" />}
                {r.canDelete && (
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}>
                    <Trash2 />
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardContent className="space-y-4 p-4">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="rp-dataset">Data</Label>
                  <NativeSelect
                    id="rp-dataset"
                    value={dataset.key}
                    onChange={(e) => {
                      setOpen(null);
                      setResult(null);
                      setChosen(starting(available.find((d) => d.key === e.target.value)!));
                    }}
                  >
                    {available.map((d) => (
                      <option key={d.key} value={d.key}>
                        {d.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                {dataset.filters.map((f) => (
                  <FilterField key={`${dataset.key}-${f.key}`} filter={f} value={definition.filters[f.key] ?? ''} onChange={(value) => change({ filters: { ...definition.filters, [f.key]: value } })} />
                ))}
                <div className="grid gap-1.5">
                  <Label htmlFor="rp-sort">Sort by</Label>
                  <NativeSelect id="rp-sort" value={definition.sortBy ?? ''} onChange={(e) => change({ sortBy: e.target.value || null })}>
                    <option value="">Default order</option>
                    {dataset.columns.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                {definition.sortBy && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="rp-order">Order</Label>
                    <NativeSelect id="rp-order" value={definition.sortOrder} onChange={(e) => change({ sortOrder: e.target.value as 'asc' | 'desc' })}>
                      <option value="asc">Lowest first (A–Z)</option>
                      <option value="desc">Highest first (Z–A)</option>
                    </NativeSelect>
                  </div>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{dataset.description}</p>
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Columns</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {dataset.columns.map((c) => (
                    <div key={c.key} className="flex items-center gap-2">
                      <Checkbox id={`rc-${c.key}`} checked={definition.columns.includes(c.key)} onCheckedChange={(on) => toggle(c.key, on === true)} />
                      <Label htmlFor={`rc-${c.key}`} className="font-normal">
                        {c.label}
                      </Label>
                    </div>
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => run(definition)} loading={busy === 'run'} disabled={!ready || busy !== null}>
                  <Play /> Run report
                </Button>
                {canAny('reports:export') &&
                  REPORT_FORMATS.map((f) => (
                    <Button key={f} variant="outline" onClick={() => exportAs(f)} loading={busy === f} disabled={!ready || busy !== null}>
                      <Download /> Export {REPORT_FORMAT_LABELS[f]}
                    </Button>
                  ))}
                {canAny('reports:create') && (
                  <Button variant="outline" onClick={() => setSaving(true)} disabled={!ready || busy !== null}>
                    <Save /> Save
                  </Button>
                )}
                {missing.length > 0 && <span className="text-sm text-muted-foreground">Choose {missing.map((f) => f.label).join(' and ')} first.</span>}
              </div>
            </CardContent>
          </Card>

          {result && (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                <CardTitle className="text-base">{open?.name ?? dataset.label}</CardTitle>
                <Badge variant="muted">{result.total === 1 ? '1 row' : `${result.total} rows`}</Badge>
              </CardHeader>
              <CardContent className="p-0">
                {result.truncated && (
                  <Alert variant="warning" className="mx-4 mb-3">
                    There are more than {result.total} records. Only the first {result.total} are included; add a filter to see the rest.
                  </Alert>
                )}
                {result.rows.length === 0 ? (
                  <EmptyState icon={FileSpreadsheet} title="No matching records" description="Try fewer filters or another date range." />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {result.columns.map((c) => (
                          <TableHead key={c.key} className={isNumeric(c) ? 'text-right' : ''}>
                            {c.label}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.rows.slice(0, SHOWN).map((row, i) => (
                        <TableRow key={i}>
                          {result.columns.map((c) => (
                            <TableCell key={c.key} className={isNumeric(c) ? 'text-right tabular-nums' : ''}>
                              {show(c, row[c.key] ?? null)}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {result.rows.length > SHOWN && <p className="px-4 py-3 text-sm text-muted-foreground">The first {SHOWN} are shown. Export the report to get them all.</p>}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
      {saving && (
        <SaveDialog
          definition={definition}
          open={open?.canEdit ? open : null}
          onClose={() => setSaving(false)}
          onSaved={(r) => {
            setSaving(false);
            setOpen(r);
            void queryClient.invalidateQueries({ queryKey: ['reports', 'saved'] });
          }}
        />
      )}
      <ScheduleDialog report={scheduling} schedule={scheduling && scheduleOf(scheduling.id)} emailReady={schedules.data?.emailReady ?? true} onClose={() => setScheduling(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        description={deleting?.isShared ? 'Colleagues you shared it with lose it too. No records are deleted.' : 'No records are deleted.'}
        confirmLabel="Delete report"
        destructive
        onConfirm={async () => {
          const r = deleting!;
          try {
            await api.delete(`/reports/${r.id}`);
            toast.success(`Report “${r.name}” deleted`);
            if (open?.id === r.id) setOpen(null);
            setDeleting(null);
            await queryClient.invalidateQueries({ queryKey: ['reports', 'saved'] });
          } catch (e) {
            toast.error(errorText(e, 'Could not delete the report.'));
          }
        }}
      />
    </>
  );
}
