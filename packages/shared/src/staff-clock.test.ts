import { describe, expect, it } from 'vitest';
import { attendanceFromPunches, parsePunchTimestamp, resolvePunch, zonedDateTime, zonedToInstant } from './staff-clock.js';

describe('punch timestamps', () => {
  it('reads the usual device formats', () => {
    expect(parsePunchTimestamp('2026-12-14 08:05:30')).toEqual({ date: '2026-12-14', time: '08:05:30', offsetMinutes: null });
    expect(parsePunchTimestamp(' 2026/12/14 8:05 ')).toEqual({ date: '2026-12-14', time: '08:05:00', offsetMinutes: null });
    expect(parsePunchTimestamp('2026-12-14T08:05:30.123Z')).toEqual({ date: '2026-12-14', time: '08:05:30', offsetMinutes: 0 });
    expect(parsePunchTimestamp('2026-12-14T08:05:30+05:00')?.offsetMinutes).toBe(300);
    expect(parsePunchTimestamp('2026-12-14T08:05:30-0330')?.offsetMinutes).toBe(-210);
  });

  it('refuses impossible or partial values', () => {
    for (const bad of ['', '2026-12-14', '14/12/2026 08:00', '2026-02-29 08:00', '2026-13-01 08:00', '2026-12-14 24:00', '2026-12-14 08:60', '2026-12-14 08:00+15:00', 'yesterday']) {
      expect(parsePunchTimestamp(bad), bad).toBeNull();
    }
    expect(parsePunchTimestamp('2028-02-29 08:00')).not.toBeNull();
  });
});

describe('time zones', () => {
  it('turns local times into instants and back', () => {
    // Pakistan is UTC+5 all year.
    expect(zonedToInstant('2026-12-14', '08:00:00', 'Asia/Karachi').toISOString()).toBe('2026-12-14T03:00:00.000Z');
    expect(zonedDateTime(new Date('2026-12-14T20:30:00Z'), 'Asia/Karachi')).toEqual({ date: '2026-12-15', time: '01:30:00' });
    expect(zonedToInstant('2026-07-01', '09:00:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(zonedToInstant('2026-12-01', '09:00:00', 'America/New_York').toISOString()).toBe('2026-12-01T14:00:00.000Z');
    // Clocks go back on 2026-11-01 in New York: 01:30 happens twice; the earlier one (EDT) is used.
    expect(zonedToInstant('2026-11-01', '01:30:00', 'America/New_York').toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });

  it('treats a missing or unknown zone as UTC', () => {
    expect(zonedToInstant('2026-12-14', '08:00:00', null).toISOString()).toBe('2026-12-14T08:00:00.000Z');
    expect(zonedDateTime(new Date('2026-12-14T08:00:00Z'), 'Not/AZone')).toEqual({ date: '2026-12-14', time: '08:00:00' });
  });

  it('keeps an explicit offset and reports the organization’s local date', () => {
    const p = resolvePunch(parsePunchTimestamp('2026-12-14T23:30:00Z')!, 'Asia/Karachi');
    expect(p).toEqual({ instant: new Date('2026-12-14T23:30:00Z'), date: '2026-12-15', time: '04:30:00' });
    expect(resolvePunch(parsePunchTimestamp('2026-12-14 08:10:00')!, 'Asia/Karachi')).toMatchObject({ date: '2026-12-14', time: '08:10:00' });
  });
});

describe('attendance from punches', () => {
  const rule = { startTime: '08:00', graceMinutes: 10 };
  it('uses the first punch for check-in, up to start time plus grace, to the minute', () => {
    expect(attendanceFromPunches(['13:45:00', '08:10:59', '12:00:00'], rule)).toEqual({ status: 'PRESENT', checkIn: '08:10', checkOut: '13:45' });
    expect(attendanceFromPunches(['08:11:00'], rule)).toEqual({ status: 'LATE', checkIn: '08:11', checkOut: null });
    expect(attendanceFromPunches(['07:59:00', '07:59:40'], { startTime: '08:00', graceMinutes: 0 })).toEqual({ status: 'PRESENT', checkIn: '07:59', checkOut: null });
    expect(attendanceFromPunches(['09:30:00'], rule, true)).toMatchObject({ status: 'HALF_DAY', checkIn: '09:30' });
    expect(attendanceFromPunches([], rule)).toBeNull();
  });
});
