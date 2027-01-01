import { describe, expect, it } from 'vitest';
import { assetSchema, depreciationPostSchema, depreciationReportSchema, libraryLabelsQuerySchema, vehicleLocationPushSchema } from './index.js';

const id = '0193e5a0-0000-7000-8000-000000000001';

describe('operations extras validation', () => {
  it('needs cost and purchase date for a useful life, and salvage within cost', () => {
    const base = { campusId: id, name: 'Laptop' };
    expect(assetSchema.safeParse({ ...base, usefulLifeMonths: 36 }).success).toBe(false);
    expect(assetSchema.safeParse({ ...base, usefulLifeMonths: 36, cost: 100, purchasedOn: '2026-01-01', salvageValue: 101 }).success).toBe(false);
    expect(assetSchema.safeParse({ ...base, usefulLifeMonths: 36, cost: 100, purchasedOn: '2026-01-01', salvageValue: 10 }).success).toBe(true);
    expect(assetSchema.safeParse({ ...base, disposedOn: '2026-02-01' }).success).toBe(false);
    expect(assetSchema.safeParse({ ...base, status: 'DISPOSED', purchasedOn: '2026-03-01', disposedOn: '2026-02-01' }).success).toBe(false);
  });

  it('reads comma-separated ids for labels', () => {
    expect(libraryLabelsQuerySchema.parse({ copyIds: `${id}, ${id}` })).toEqual({ bookIds: [], copyIds: [id] });
    expect(libraryLabelsQuerySchema.safeParse({}).success).toBe(false);
    expect(libraryLabelsQuerySchema.safeParse({ bookIds: 'x' }).success).toBe(false);
  });

  it('checks the month to post depreciation for', () => {
    expect(depreciationPostSchema.safeParse({ month: '2026-13' }).success).toBe(false);
    expect(depreciationPostSchema.safeParse({ month: '2026-1' }).success).toBe(false);
    expect(depreciationPostSchema.safeParse({ month: '2026-12', campusId: 'nope' }).success).toBe(false);
    expect(depreciationPostSchema.safeParse({ month: '2026-12' }).success).toBe(true);
  });

  it('checks the depreciation period', () => {
    expect(depreciationReportSchema.safeParse({ from: '2026-12-31', to: '2026-01-01' }).success).toBe(false);
    expect(depreciationReportSchema.safeParse({ from: '2026-01-01', to: '2026-12-31' }).success).toBe(true);
  });

  it('accepts one position or a batch', () => {
    const p = { latitude: 31.5, longitude: 74.3, recordedAt: '2026-12-27T08:00:00Z' };
    expect(vehicleLocationPushSchema.parse(p)).toHaveLength(1);
    expect(vehicleLocationPushSchema.parse({ points: [p, p] })).toHaveLength(2);
    expect(vehicleLocationPushSchema.safeParse({ ...p, latitude: 90.1 }).success).toBe(false);
    expect(vehicleLocationPushSchema.safeParse({ ...p, recordedAt: '2026-12-27T08:00:00' }).success).toBe(false);
    expect(vehicleLocationPushSchema.safeParse({ points: [] }).success).toBe(false);
  });
});
