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
