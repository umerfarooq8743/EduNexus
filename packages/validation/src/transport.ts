import { z } from 'zod';
import { TRANSPORT_DIRECTIONS } from '@school/shared';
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
