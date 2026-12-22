import { describe, expect, it } from 'vitest';
import { orderStatusAfterReceipt, orderValue } from './inventory.js';

const line = (quantity: number, unitPrice: number, received = 0) => ({ quantity, unitPrice, received });

describe('purchase orders', () => {
  it('values orders without rounding drift', () => {
    expect(orderValue([line(3, 0.1), line(2.5, 19.99)])).toBe(50.28);
    expect(orderValue([line(3, 0.1, 1), line(2.5, 19.99, 0)], 'received')).toBe(0.1);
  });
  it('knows how much of an order has arrived', () => {
    expect(orderStatusAfterReceipt([line(5, 1), line(2, 1)])).toBe('APPROVED');
    expect(orderStatusAfterReceipt([line(5, 1, 5), line(2, 1)])).toBe('PARTIALLY_RECEIVED');
    expect(orderStatusAfterReceipt([line(5, 1, 5), line(2, 1, 2)])).toBe('RECEIVED');
  });
});
