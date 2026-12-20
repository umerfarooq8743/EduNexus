import { z } from 'zod';
import { DELIVERY_STATUSES, NOTIFICATION_CHANNELS, NOTIFICATION_EVENTS } from '@school/shared';
import { idSchema, listQuerySchema, queryBoolean, requiredText } from './common.js';

export const myNotificationsQuerySchema = listQuerySchema.extend({
  unread: queryBoolean.optional(),
});
export type MyNotificationsQuery = z.infer<typeof myNotificationsQuerySchema>;

export const updatePreferencesSchema = z.object({
  preferences: z
    .array(z.object({ event: z.enum(NOTIFICATION_EVENTS), channel: z.enum(NOTIFICATION_CHANNELS).exclude(['IN_APP']), isEnabled: z.boolean() }))
    .min(1)
    .max(60),
});
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

export const updateNotificationSettingSchema = z.object({
  isEnabled: z.boolean(),
  subject: z.string().trim().max(200).nullish().transform((v) => v || null),
  body: z.string().trim().max(2000).nullish().transform((v) => v || null),
});
export type UpdateNotificationSettingInput = z.infer<typeof updateNotificationSettingSchema>;

export const deliveryListQuerySchema = listQuerySchema.extend({
  status: z.enum(DELIVERY_STATUSES).optional(),
  channel: z.enum(NOTIFICATION_CHANNELS).exclude(['IN_APP']).optional(),
  event: z.enum(NOTIFICATION_EVENTS).optional(),
});
export type DeliveryListQuery = z.infer<typeof deliveryListQuerySchema>;

export const createBroadcastSchema = z
  .object({
    campusId: idSchema.nullish().transform((v) => v ?? null),
    title: requiredText('Title', 200),
    body: requiredText('Message', 2000),
    roleIds: z.array(idSchema).max(30).default([]),
    toGuardians: z.boolean().default(false),
    channels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1, 'Choose at least one channel').max(4),
    /** ISO date-time; empty = send now. */
    scheduledFor: z.iso.datetime({ offset: true, message: 'Enter a valid date and time' }).nullish().transform((v) => v ?? null),
  })
  .refine((b) => b.roleIds.length > 0 || b.toGuardians, { path: ['roleIds'], message: 'Choose at least one role, or guardians' })
  .refine((b) => !b.toGuardians || b.campusId !== null, { path: ['campusId'], message: 'Choose a campus to reach guardians' });
export type CreateBroadcastInput = z.infer<typeof createBroadcastSchema>;

export const broadcastListQuerySchema = listQuerySchema;
export type BroadcastListQuery = z.infer<typeof broadcastListQuerySchema>;
