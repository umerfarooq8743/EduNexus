'use client';

import { ISO_WEEKDAY_LABELS, REPORT_FORMATS, REPORT_FORMAT_LABELS, REPORT_FREQUENCIES, REPORT_FREQUENCY_LABELS, type ReportFormat, type ReportFrequency } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert } from '@school/ui/display';
import { NativeSelect } from '@school/ui/form-controls';
import { Field, FormDialog, useDialogState, useSave } from '@/features/operations/kit';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';

export interface ReportSchedule {
  reportId: string;
  frequency: ReportFrequency;
  onDay: number | null;
  format: ReportFormat;
  nextRunAt: string;
  lastSentAt: string | null;
  lastError: string | null;
}

export function ScheduleDialog({ report, schedule, emailReady, onClose }: { report: { id: string; name: string } | null; schedule: ReportSchedule | null; emailReady: boolean; onClose: () => void }) {
  const { user } = useSession();
  const { busy, save } = useSave('reports');
  const [v, set] = useDialogState<{ frequency: ReportFrequency; onDay: number; format: ReportFormat }>(report?.id ?? false, () => ({ frequency: schedule?.frequency ?? 'WEEKLY', onDay: schedule?.onDay ?? 1, format: schedule?.format ?? 'XLSX' }));
  const days = v.frequency === 'WEEKLY' ? ISO_WEEKDAY_LABELS.map((label, i) => ({ value: i + 1, label })) : Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: String(i + 1) }));
  return (
    <FormDialog
      open={report !== null}
      onOpenChange={(o) => !o && onClose()}
      title={`Email “${report?.name ?? ''}”`}
      description={`Sent to you (${user.email}) in the early morning. Dates saved in the report move along: a daily report covers yesterday, a weekly one the last seven days and a monthly one the last month.`}
      submitLabel="Save schedule"
      busy={busy}
      onSubmit={() => save(() => api.put(`/reports/${report!.id}/schedule`, { ...v, onDay: v.frequency === 'DAILY' ? null : v.onDay }), 'Schedule saved', 'Could not save the schedule.')}
    >
      <Field id="rs-frequency" label="How often">
        <NativeSelect id="rs-frequency" value={v.frequency} onChange={(e) => set({ frequency: e.target.value as ReportFrequency, onDay: 1 })}>
          {REPORT_FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {REPORT_FREQUENCY_LABELS[f]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {v.frequency !== 'DAILY' && (
        <Field id="rs-day" label={v.frequency === 'WEEKLY' ? 'Day' : 'Day of the month'}>
          <NativeSelect id="rs-day" value={v.onDay} onChange={(e) => set({ onDay: Number(e.target.value) })}>
            {days.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <Field id="rs-format" label="File">
        <NativeSelect id="rs-format" value={v.format} onChange={(e) => set({ format: e.target.value as ReportFormat })}>
          {REPORT_FORMATS.map((f) => (
            <option key={f} value={f}>
              {REPORT_FORMAT_LABELS[f]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="space-y-2 text-sm sm:col-span-2">
        {!emailReady && <Alert variant="warning">Email isn’t set up on this system yet, so nothing will arrive until the administrator configures it.</Alert>}
        {schedule?.lastError && <Alert variant="destructive">Last attempt failed: {schedule.lastError}</Alert>}
        {schedule && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground">
              Next: {formatDateTime(schedule.nextRunAt)}
              {schedule.lastSentAt ? ` · last sent ${formatDateTime(schedule.lastSentAt)}` : ''}
            </span>
            <Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={async () => (await save(() => api.delete(`/reports/${report!.id}/schedule`), 'Schedule removed', 'Could not remove the schedule.')) && onClose()}>
              Stop emailing
            </Button>
          </div>
        )}
      </div>
    </FormDialog>
  );
}
