import { describe, expect, it } from 'vitest';
import { openStreetMapUrl, timeAgoLabel, withTransportFare } from './transport.js';

describe('transport fare on fee vouchers', () => {
  const items = [
    { feeHeadId: 't', feeHeadName: 'Tuition', amount: 5000, frequency: 'MONTHLY' as const },
    { feeHeadId: 'bus', feeHeadName: 'Transport', amount: 1000, frequency: 'MONTHLY' as const },
  ];
  it('replaces a class-wide transport amount instead of adding to it', () => {
    expect(withTransportFare(items, { feeHeadId: 'bus', description: 'Transport: Mall Road', amount: 2500 })).toEqual([items[0], { feeHeadId: 'bus', feeHeadName: 'Transport: Mall Road', amount: 2500, frequency: 'MONTHLY' }]);
  });
  it('leaves other students alone', () => {
    expect(withTransportFare(items, null)).toEqual(items);
  });
});

describe('vehicle position', () => {
  it('links to OpenStreetMap with six decimals', () => {
    expect(openStreetMapUrl(31.5204, 74.3587)).toBe('https://www.openstreetmap.org/?mlat=31.520400&mlon=74.358700#map=17/31.520400/74.358700');
    expect(openStreetMapUrl(-33.8688197, 151.2092956, 15)).toBe('https://www.openstreetmap.org/?mlat=-33.868820&mlon=151.209296#map=15/-33.868820/151.209296');
  });
  it('says how long ago a position was sent', () => {
    const now = new Date('2026-12-27T12:00:00Z');
    expect(timeAgoLabel('2026-12-27T11:59:30Z', now)).toBe('just now');
    expect(timeAgoLabel('2026-12-27T11:59:00Z', now)).toBe('1 minute ago');
    expect(timeAgoLabel('2026-12-27T09:00:00Z', now)).toBe('3 hours ago');
    expect(timeAgoLabel('2026-12-25T12:00:00Z', now)).toBe('2 days ago');
    expect(timeAgoLabel('2026-12-27T12:05:00Z', now)).toBe('just now');
  });
});
