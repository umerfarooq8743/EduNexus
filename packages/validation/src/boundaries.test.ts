import { MAX_DEVICE_PUSH_PUNCHES, MAX_PUNCH_IMPORT_ROWS, VEHICLE_LOCATION_BATCH_MAX } from '@school/shared';
import { describe, expect, it } from 'vitest';
import { devicePunchesSchema, punchImportSchema, staffClockSettingsSchema, vehicleLocationPushSchema } from './index.js';

// Exact limits of the device and import endpoints: the last allowed size passes, one more is refused.

const id = '0193e5a0-0000-7000-8000-000000000001';
const punch = { employeeNumber: 'EMP-1', timestamp: '2026-12-31 23:59:59' };
const point = { latitude: 24.86, longitude: 67.0, recordedAt: '2026-12-31T23:59:59+05:00' };

describe('device punch push size', () => {
  it(`accepts ${MAX_DEVICE_PUSH_PUNCHES} punches and refuses ${MAX_DEVICE_PUSH_PUNCHES + 1}`, () => {
    expect(MAX_DEVICE_PUSH_PUNCHES).toBe(500);
    expect(devicePunchesSchema.safeParse({ punches: Array(MAX_DEVICE_PUSH_PUNCHES).fill(punch) }).success).toBe(true);
    expect(devicePunchesSchema.safeParse({ punches: Array(MAX_DEVICE_PUSH_PUNCHES + 1).fill(punch) }).success).toBe(false);
    expect(devicePunchesSchema.safeParse({ punches: [] }).success).toBe(false);
  });

  it('refuses impossible timestamps at month and year ends', () => {
    const ok = (timestamp: string) => devicePunchesSchema.safeParse({ punches: [{ ...punch, timestamp }] }).success;
    expect(ok('2026-12-31 23:59:59')).toBe(true);
    expect(ok('2027-01-01 00:00')).toBe(true);
    expect(ok('2028-02-29 08:00')).toBe(true); // leap year
    expect(ok('2027-02-29 08:00')).toBe(false);
    expect(ok('2026-04-31 08:00')).toBe(false);
    expect(ok('2026-12-31 24:00')).toBe(false);
    expect(ok('2026-13-01 08:00')).toBe(false);
    expect(ok('2026-12-31 08:00+15:00')).toBe(false);
  });
});

describe('punch file import size', () => {
  it(`accepts ${MAX_PUNCH_IMPORT_ROWS} rows and refuses ${MAX_PUNCH_IMPORT_ROWS + 1}`, () => {
    expect(MAX_PUNCH_IMPORT_ROWS).toBe(5000);
    const body = (n: number) => ({ campusId: id, fileName: 'p.csv', rows: Array(n).fill(punch) });
    expect(punchImportSchema.safeParse(body(MAX_PUNCH_IMPORT_ROWS)).success).toBe(true);
    expect(punchImportSchema.safeParse(body(MAX_PUNCH_IMPORT_ROWS + 1)).success).toBe(false);
  });

  it('is a dry run unless asked otherwise', () => {
    expect(punchImportSchema.parse({ campusId: id, fileName: 'p.csv', rows: [punch] }).dryRun).toBe(true);
  });
});

describe('staff clock grace minutes', () => {
  const grace = (graceMinutes: unknown) => staffClockSettingsSchema.safeParse({ campusId: id, startTime: '08:00', graceMinutes }).success;
  it('allows 0 to 240 whole minutes', () => {
    expect(grace(0)).toBe(true);
    expect(grace(240)).toBe(true);
    expect(grace('15')).toBe(true);
    expect(grace(241)).toBe(false);
    expect(grace(-1)).toBe(false);
    expect(grace(1.5)).toBe(false);
  });
});

describe('vehicle location batch size', () => {
  it(`accepts ${VEHICLE_LOCATION_BATCH_MAX} points and refuses ${VEHICLE_LOCATION_BATCH_MAX + 1}`, () => {
    expect(VEHICLE_LOCATION_BATCH_MAX).toBe(100);
    expect(vehicleLocationPushSchema.parse({ points: Array(VEHICLE_LOCATION_BATCH_MAX).fill(point) })).toHaveLength(VEHICLE_LOCATION_BATCH_MAX);
    expect(vehicleLocationPushSchema.safeParse({ points: Array(VEHICLE_LOCATION_BATCH_MAX + 1).fill(point) }).success).toBe(false);
    expect(vehicleLocationPushSchema.safeParse({ points: [] }).success).toBe(false);
  });

  it('takes a single point as a batch of one and checks coordinate limits', () => {
    expect(vehicleLocationPushSchema.parse(point)).toHaveLength(1);
    expect(vehicleLocationPushSchema.safeParse({ ...point, latitude: 90 }).success).toBe(true);
    expect(vehicleLocationPushSchema.safeParse({ ...point, latitude: 90.0001 }).success).toBe(false);
    expect(vehicleLocationPushSchema.safeParse({ ...point, longitude: -180 }).success).toBe(true);
    expect(vehicleLocationPushSchema.safeParse({ ...point, longitude: -180.0001 }).success).toBe(false);
    expect(vehicleLocationPushSchema.safeParse({ ...point, latitude: '24.8' }).success).toBe(false);
    expect(vehicleLocationPushSchema.safeParse({ ...point, recordedAt: '2026-12-31T23:59:59' }).success).toBe(false); // no zone
  });
});
