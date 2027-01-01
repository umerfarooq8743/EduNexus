// Staff attendance from biometric / card-reader punches (Phase E).
// Punches arrive from a device push or an imported device file. Each one is a moment in time; the organization's
// time zone turns it into a local date and time, and the first punch of a working day becomes the check-in.

export const STAFF_ATTENDANCE_SOURCES = ['MANUAL', 'DEVICE'] as const;
export type StaffAttendanceSource = (typeof STAFF_ATTENDANCE_SOURCES)[number];
export const STAFF_ATTENDANCE_SOURCE_LABELS: Record<StaffAttendanceSource, string> = {
  MANUAL: 'Marked by hand',
  DEVICE: 'From punches',
};

export const PUNCH_SOURCES = ['DEVICE', 'IMPORT'] as const;
export type PunchSource = (typeof PUNCH_SOURCES)[number];
export const PUNCH_SOURCE_LABELS: Record<PunchSource, string> = {
  DEVICE: 'Device',
  IMPORT: 'Imported file',
};

/** Rows in one imported punch file. */
export const MAX_PUNCH_IMPORT_ROWS = 5000;
/** Punches in one device push. */
export const MAX_DEVICE_PUSH_PUNCHES = 500;
/** Device clocks drift: punches up to this far ahead of the server clock are accepted. */
export const PUNCH_CLOCK_SKEW_MS = 5 * 60_000;

export interface PunchTimestamp {
  /** YYYY-MM-DD as written in the file. */
  date: string;
  /** HH:mm:ss as written in the file (seconds default to 00). */
  time: string;
  /** Offset from UTC in minutes when the timestamp carries one (`Z`, `+05:00`); null = local time. */
  offsetMinutes: number | null;
}

const TIMESTAMP = /^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Reads a device timestamp: `YYYY-MM-DD HH:mm[:ss]` (also with `/` or a `T`), optionally followed by `Z` or an
 * offset such as `+05:00`. Timestamps without an offset are the organization's local time, which is what
 * devices export. Returns null when the text isn't a valid timestamp.
 */
export function parsePunchTimestamp(raw: string): PunchTimestamp | null {
  const m = TIMESTAMP.exec(raw.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || s > 59) return null;
  let offsetMinutes: number | null = null;
  const zone = m[7];
  if (zone) {
    if (zone.toUpperCase() === 'Z') offsetMinutes = 0;
    else {
      const digits = zone.replace(':', '');
      const oh = Number(digits.slice(1, 3));
      const om = Number(digits.slice(3, 5));
      if (oh > 14 || om > 59) return null;
      offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (oh * 60 + om);
    }
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${pad(h)}:${pad(mi)}:${pad(s)}`, offsetMinutes };
}

function formatter(timeZone: string | null | undefined): Intl.DateTimeFormat {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' } as const;
  try {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timeZone || 'UTC' });
  } catch {
    // Same fallback as the organization's "today": an unknown zone is treated as UTC.
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' });
  }
}

/** The wall-clock date (YYYY-MM-DD) and time (HH:mm:ss) of an instant in a time zone. */
export function zonedDateTime(instant: Date, timeZone: string | null | undefined): { date: string; time: string } {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(instant).map((p) => [p.type, p.value]));
  return { date: `${parts['year']}-${parts['month']}-${parts['day']}`, time: `${parts['hour']}:${parts['minute']}:${parts['second']}` };
}

const wallClockMs = (date: string, time: string) => Date.parse(`${date}T${time}Z`);

/**
 * The instant at which clocks in `timeZone` show `date` `time`. Around a daylight-saving change (a time that
 * happens twice, or a skipped hour) the earlier of the two possible moments is used.
 */
export function zonedToInstant(date: string, time: string, timeZone: string | null | undefined): Date {
  const wall = wallClockMs(date, time);
  const offsetAt = (t: number) => {
    const z = zonedDateTime(new Date(t), timeZone);
    return wallClockMs(z.date, z.time) - t;
  };
  const first = offsetAt(wall);
  const guess = wall - first;
  const second = offsetAt(guess);
  return new Date(second === first ? guess : Math.min(guess, wall - second));
}

/** A parsed punch as an instant plus the organization's local date and time (HH:mm:ss). */
export function resolvePunch(p: PunchTimestamp, timeZone: string | null | undefined): { instant: Date; date: string; time: string } {
  const instant = p.offsetMinutes === null ? zonedToInstant(p.date, p.time, timeZone) : new Date(wallClockMs(p.date, p.time) - p.offsetMinutes * 60_000);
  return { instant, ...zonedDateTime(instant, timeZone) };
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export interface PunchDay {
  status: 'PRESENT' | 'LATE' | 'HALF_DAY';
  /** HH:mm of the first punch. */
  checkIn: string;
  /** HH:mm of the last punch, when it is at least a minute after the first. */
  checkOut: string | null;
}

/**
 * A day's attendance from its punches (local times, any order). The first punch is the check-in: on time (present)
 * up to the campus start time plus the grace minutes, counted to the minute, and late after that. So with an 08:00
 * start and 10 minutes' grace, 08:10:59 is on time and 08:11 is late. The last punch is the check-out. On a day of
 * approved half-day leave the day is a half day.
 */
export function attendanceFromPunches(times: readonly string[], rule: { startTime: string; graceMinutes: number }, halfDayLeave = false): PunchDay | null {
  if (!times.length) return null;
  const sorted = [...times].sort();
  const checkIn = sorted[0]!.slice(0, 5);
  const last = sorted[sorted.length - 1]!.slice(0, 5);
  const onTime = minutesOf(checkIn) <= minutesOf(rule.startTime) + rule.graceMinutes;
  return { status: halfDayLeave ? 'HALF_DAY' : onTime ? 'PRESENT' : 'LATE', checkIn, checkOut: last > checkIn ? last : null };
}
