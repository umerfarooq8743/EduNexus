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

// ── Vehicle locations (from a tracking device) ───────────────────────────────

/** Most points a device may send in one request (for devices that buffer while offline). */
export const VEHICLE_LOCATION_BATCH_MAX = 100;
/** A point may be timestamped at most this far ahead of the server clock (clock drift). */
export const VEHICLE_LOCATION_FUTURE_SECONDS = 300;

/** A link that opens the position on OpenStreetMap (no map SDK or key needed). */
export function openStreetMapUrl(latitude: number, longitude: number, zoom = 17): string {
  const lat = latitude.toFixed(6);
  const lng = longitude.toFixed(6);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=${zoom}/${lat}/${lng}`;
}

/** "2 minutes ago", "3 hours ago", "4 days ago" for the time of the last known position. */
export function timeAgoLabel(at: string | Date, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(at).getTime()) / 1000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'} ago`;
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return unit(Math.floor(seconds / 60), 'minute');
  if (seconds < 86_400) return unit(Math.floor(seconds / 3600), 'hour');
  return unit(Math.floor(seconds / 86_400), 'day');
}
