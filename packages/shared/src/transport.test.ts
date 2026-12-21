import { describe, expect, it } from 'vitest';
import { withTransportFare } from './transport.js';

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
