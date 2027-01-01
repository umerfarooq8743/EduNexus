import { describe, expect, it } from 'vitest';
import { attendanceFromPunches, parsePunchTimestamp, resolvePunch, zonedDateTime, zonedToInstant } from './staff-clock.js';

describe('grace boundaries', () => {
  it('with no grace, the start minute itself is on time and the next is late', () => {
    const rule = { startTime: '08:00', graceMinutes: 0 };
    expect(attendanceFromPunches(['08:00:00'], rule)?.status).toBe('PRESENT');
    expect(attendanceFromPunches(['08:00:59'], rule)?.status).toBe('PRESENT');
    expect(attendanceFromPunches(['08:01:00'], rule)?.status).toBe('LATE');
  });

  it('with the largest grace (240), the last minute of grace is on time', () => {
    const rule = { startTime: '08:00', graceMinutes: 240 };
    expect(attendanceFromPunches(['12:00:59'], rule)?.status).toBe('PRESENT');
    expect(attendanceFromPunches(['12:01:00'], rule)?.status).toBe('LATE');
  });

  it('does not invent a check-out for punches in the same minute', () => {
    expect(attendanceFromPunches(['08:05:00', '08:05:59'], { startTime: '08:00', graceMinutes: 10 })).toEqual({ status: 'PRESENT', checkIn: '08:05', checkOut: null });
    expect(attendanceFromPunches(['08:05:59', '08:06:00'], { startTime: '08:00', graceMinutes: 10 })).toEqual({ status: 'PRESENT', checkIn: '08:05', checkOut: '08:06' });
  });
});

describe('year and month ends in Asia/Karachi (UTC+5, no daylight saving)', () => {
  const TZ = 'Asia/Karachi';
  it('puts a UTC evening punch on the next local day, across the year end', () => {
    expect(zonedDateTime(new Date('2026-12-31T18:59:59Z'), TZ)).toEqual({ date: '2026-12-31', time: '23:59:59' });
    expect(zonedDateTime(new Date('2026-12-31T19:00:00Z'), TZ)).toEqual({ date: '2027-01-01', time: '00:00:00' });
    expect(resolvePunch(parsePunchTimestamp('2026-12-31T19:00:00Z')!, TZ)).toMatchObject({ date: '2027-01-01', time: '00:00:00' });
  });

  it('turns local midnight into the previous UTC day', () => {
    expect(zonedToInstant('2027-01-01', '00:00:00', TZ).toISOString()).toBe('2026-12-31T19:00:00.000Z');
    expect(zonedToInstant('2027-03-01', '00:30:00', TZ).toISOString()).toBe('2027-02-28T19:30:00.000Z');
    expect(zonedToInstant('2028-03-01', '00:30:00', TZ).toISOString()).toBe('2028-02-29T19:30:00.000Z');
  });

  it('is the same offset in summer and winter', () => {
    expect(zonedToInstant('2026-06-21', '08:00:00', TZ).toISOString()).toBe('2026-06-21T03:00:00.000Z');
    expect(zonedToInstant('2026-12-21', '08:00:00', TZ).toISOString()).toBe('2026-12-21T03:00:00.000Z');
  });
});
