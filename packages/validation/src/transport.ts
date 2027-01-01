import { z } from 'zod';
import { TRANSPORT_DIRECTIONS, VEHICLE_LOCATION_BATCH_MAX } from '@school/shared';
import { dateSchema, idSchema, listQuerySchema, optionalText, queryBoolean, requiredText, timeSchema } from './common.js';

const fare = z.coerce.number({ message: 'Fare is required' }).min(0, 'Use 0 or more').max(9_999_999, 'Too large').multipleOf(0.01, 'Use at most two decimals');
const optionalTime = z
  .union([timeSchema, z.literal('')])
  .nullish()
  .transform((v) => (v ? v : null));

export const transportSettingsSchema = z.object({ feeHeadId: idSchema.nullable() });
export type TransportSettingsInput = z.infer<typeof transportSettingsSchema>;

const vehicleFields = z.object({
  registrationNumber: requiredText('Registration number', 20).transform((v) => v.toUpperCase().replace(/\s+/g, ' ')),
  description: optionalText(120),
  capacity: z.coerce.number({ message: 'Seats are required' }).int('Use a whole number').min(1, 'Use at least 1').max(200, 'Use at most 200'),
  driverName: requiredText('Driver name', 120),
  driverPhone: requiredText('Driver phone', 30).pipe(z.string().regex(/^\+?[0-9 ()-]{6,20}$/, 'Enter a valid phone number')),
  driverLicense: optionalText(40),
  insuranceExpiry: dateSchema.nullish(),
  fitnessExpiry: dateSchema.nullish(),
});
export const vehicleSchema = vehicleFields.extend({ campusId: idSchema });
export type VehicleInput = z.infer<typeof vehicleSchema>;
export const updateVehicleSchema = vehicleFields.extend({ isActive: z.boolean() });
export type UpdateVehicleInput = z.infer<typeof updateVehicleSchema>;

const routeFields = z.object({
  name: requiredText('Name', 100),
  vehicleId: idSchema.nullish(),
  stops: z
    .array(z.object({ id: idSchema.nullish(), name: requiredText('Stop name', 100), pickupTime: optionalTime, dropTime: optionalTime, fare }))
    .min(1, 'Add at least one stop')
    .max(60, 'Use at most 60 stops')
    .refine((stops) => new Set(stops.map((s) => s.name.toLowerCase())).size === stops.length, 'Two stops have the same name'),
});
export const routeSchema = routeFields.extend({ campusId: idSchema });
export type RouteInput = z.infer<typeof routeSchema>;
export const updateRouteSchema = routeFields.extend({ isActive: z.boolean() });
export type UpdateRouteInput = z.infer<typeof updateRouteSchema>;

/** `fare` left out means the stop's fare. An existing seat is ended the day before the new one starts. */
export const allocationSchema = z.object({ studentId: idSchema, stopId: idSchema, direction: z.enum(TRANSPORT_DIRECTIONS).default('BOTH'), startDate: dateSchema, fare: fare.nullish() });
export type AllocationInput = z.infer<typeof allocationSchema>;
export const endAllocationSchema = z.object({ endDate: dateSchema });
export type EndAllocationInput = z.infer<typeof endAllocationSchema>;

export const transportListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional() });
export type TransportListQuery = z.infer<typeof transportListQuerySchema>;
export const allocationListQuerySchema = transportListQuerySchema.extend({ routeId: idSchema.optional(), studentId: idSchema.optional(), current: queryBoolean.optional() });
export type AllocationListQuery = z.infer<typeof allocationListQuerySchema>;

/** A tracking device in a vehicle; it gets a secret token to send positions with. */
export const trackingDeviceSchema = z.object({ name: requiredText('Device name', 80) });
export type TrackingDeviceInput = z.infer<typeof trackingDeviceSchema>;

const coordinate = (label: string, limit: number) =>
  z
    .number({ message: `${label} must be a number` })
    .min(-limit, `${label} must be between -${limit} and ${limit}`)
    .max(limit, `${label} must be between -${limit} and ${limit}`);
/** One position from a device. Times need a timezone (e.g. 2026-12-27T08:15:00Z). */
export const vehicleLocationPointSchema = z.object({
  latitude: coordinate('Latitude', 90),
  longitude: coordinate('Longitude', 180),
  speedKmh: z.number().min(0, 'Speed cannot be negative').max(300, 'Speed must be at most 300 km/h').nullish(),
  heading: z.number().min(0, 'Heading must be 0–360').max(360, 'Heading must be 0–360').nullish(),
  accuracyM: z.number().min(0, 'Accuracy cannot be negative').max(100_000, 'Accuracy is too large').nullish(),
  recordedAt: z.iso.datetime({ offset: true, message: 'recordedAt must be an ISO date and time with a timezone' }),
});
export type VehicleLocationPoint = z.infer<typeof vehicleLocationPointSchema>;
/** One point, or several (oldest first) from a device that was offline. */
export const vehicleLocationPushSchema = z.union([
  vehicleLocationPointSchema.transform((p) => [p]),
  z
    .object({ points: z.array(vehicleLocationPointSchema).min(1, 'Send at least one point').max(VEHICLE_LOCATION_BATCH_MAX, `Send at most ${VEHICLE_LOCATION_BATCH_MAX} points at a time`) })
    .transform((b) => b.points),
]);
export type VehicleLocationPush = z.infer<typeof vehicleLocationPushSchema>;
