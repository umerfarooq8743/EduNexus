import type { StructureItemInput } from './finance.js';

export const TRANSPORT_DIRECTIONS = ['BOTH', 'PICKUP', 'DROP'] as const;
export type TransportDirection = (typeof TRANSPORT_DIRECTIONS)[number];
export const TRANSPORT_DIRECTION_LABELS: Record<TransportDirection, string> = { BOTH: 'Both ways', PICKUP: 'To school only', DROP: 'To home only' };

/**
 * A student's fee items for the month with their bus fare. The fare takes the place of any class-wide amount under the
 * same fee head, so nobody pays for transport twice.
 */
export function withTransportFare(items: readonly StructureItemInput[], fare: { feeHeadId: string; description: string; amount: number } | null | undefined): StructureItemInput[] {
  if (!fare) return [...items];
  return [...items.filter((i) => i.feeHeadId !== fare.feeHeadId), { feeHeadId: fare.feeHeadId, feeHeadName: fare.description, amount: fare.amount, frequency: 'MONTHLY' }];
}
