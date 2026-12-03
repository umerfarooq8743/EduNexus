/** Convert an ISO calendar date (YYYY-MM-DD) to a UTC-midnight Date for DATE columns. */
export function toDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Format a DATE column value back to YYYY-MM-DD. */
export function fromDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Minutes since midnight for an HH:mm string. */
export function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** Half-open interval overlap: [aStart, aEnd) intersects [bStart, bEnd). */
export function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** Fields stored as DATE columns; serialized as YYYY-MM-DD so the UI never shifts a day. */
const DATE_ONLY_KEYS = new Set([
  'dateOfBirth',
  'admissionDate',
  'startDate',
  'endDate',
  'date',
  'followUpDate',
]);

type DateOnlyKey = 'dateOfBirth' | 'admissionDate' | 'startDate' | 'endDate' | 'date' | 'followUpDate';

/** Type of a value after `presentDateOnly`: DATE-column fields become strings. */
export type DateOnlyPresented<T> = T extends Date
  ? T
  : T extends { toFixed: (...args: never[]) => unknown }
    ? T
    : T extends readonly (infer U)[]
      ? DateOnlyPresented<U>[]
      : T extends object
        ? {
            [K in keyof T]: K extends DateOnlyKey
              ? T[K] extends Date
                ? string
                : T[K] extends Date | null
                  ? string | null
                  : DateOnlyPresented<T[K]>
              : DateOnlyPresented<T[K]>;
          }
        : T;

/** Recursively convert DATE-column values (by key) to YYYY-MM-DD strings for API responses. */
export function presentDateOnly<T>(value: T): DateOnlyPresented<T>;
export function presentDateOnly(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => presentDateOnly(v as unknown));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    if (typeof (value as { toFixed?: unknown }).toFixed === 'function') return value; // Decimal
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = v instanceof Date && DATE_ONLY_KEYS.has(k) ? fromDateOnly(v) : presentDateOnly(v);
    }
    return out;
  }
  return value;
}

/** Today's calendar date (UTC) as YYYY-MM-DD. */
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Today's calendar date (YYYY-MM-DD) in an IANA timezone (falls back to UTC if invalid). */
export function todayIn(timeZone: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return todayIso();
  }
}

/** Weekday key (MON…SUN) of a YYYY-MM-DD date. */
export function weekdayOf(date: string): 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN' {
  const keys = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
  return keys[toDateOnly(date).getUTCDay()]!;
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = toDateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fromDateOnly(d);
}
