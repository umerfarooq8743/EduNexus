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

/** Recursively convert DATE-column values (by key) to YYYY-MM-DD strings for API responses. */
export function presentDateOnly<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => presentDateOnly(v) as unknown) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    if (typeof (value as { toFixed?: unknown }).toFixed === 'function') return value; // Decimal
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = v instanceof Date && DATE_ONLY_KEYS.has(k) ? fromDateOnly(v) : presentDateOnly(v);
    }
    return out as T;
  }
  return value;
}

/** Today's calendar date (UTC) as YYYY-MM-DD. */
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
