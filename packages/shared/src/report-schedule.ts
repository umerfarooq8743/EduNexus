export const REPORT_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type ReportFrequency = (typeof REPORT_FREQUENCIES)[number];
export const REPORT_FREQUENCY_LABELS: Record<ReportFrequency, string> = { DAILY: 'Every day', WEEKLY: 'Every week', MONTHLY: 'Every month' };
export const REPORT_FORMATS = ['XLSX', 'CSV'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const REPORT_FORMAT_LABELS: Record<ReportFormat, string> = { XLSX: 'Excel', CSV: 'CSV' };
export const ISO_WEEKDAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
/** Local hour at which scheduled reports are prepared. */
export const REPORT_HOUR = 6;

const DAY = 86_400_000;
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The first delivery date after `after` (both local dates, YYYY-MM-DD). */
export function nextReportDate(frequency: ReportFrequency, onDay: number | null, after: string): string {
  for (let ms = parse(after) + DAY; ; ms += DAY) {
    const d = new Date(ms);
    if (frequency === 'DAILY' || (frequency === 'WEEKLY' ? d.getUTCDay() || 7 : d.getUTCDate()) === (onDay ?? 1)) return iso(ms);
  }
}

/**
 * Moves a report's saved dates to the period that has just ended, so a scheduled report never repeats old data:
 * yesterday, the last seven days, or last month. A month filter becomes last month for monthly reports, else the
 * month of yesterday. Filters that aren't set stay unset.
 */
export function rollReportFilters(filters: Readonly<Record<string, string>>, frequency: ReportFrequency, today: string): Record<string, string> {
  const yesterday = iso(parse(today) - DAY);
  const lastMonth = iso(parse(`${today.slice(0, 7)}-01`) - DAY);
  const [from, to] = frequency === 'MONTHLY' ? [`${lastMonth.slice(0, 7)}-01`, lastMonth] : [frequency === 'WEEKLY' ? iso(parse(today) - 7 * DAY) : yesterday, yesterday];
  const out = { ...filters };
  if (out['from']) out['from'] = from;
  if (out['to']) out['to'] = to;
  if (out['period']) out['period'] = to.slice(0, 7);
  return out;
}

/** The instant of a local wall-clock hour in a time zone. */
export function zonedInstant(date: string, hour: number, timeZone: string): Date {
  const wanted = parse(date) + hour * 3_600_000;
  const localAt = (ms: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(ms).map((x) => [x.type, x.value]));
    return Date.parse(`${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}:00Z`);
  };
  // Twice, because the offset may change between the first guess and the answer.
  let ms = wanted - (localAt(wanted) - wanted);
  ms = wanted - (localAt(ms) - ms);
  return new Date(ms);
}
