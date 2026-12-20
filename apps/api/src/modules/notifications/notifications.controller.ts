import { BadRequestException, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { NOTIFICATION_CHANNELS, NOTIFICATION_EVENTS, type NotificationChannel, type NotificationEvent } from '@school/shared';
import {
  broadcastListQuerySchema,
  createBroadcastSchema,
  deliveryListQuerySchema,
  myNotificationsQuerySchema,
  updateNotificationSettingSchema,
  updatePreferencesSchema,
  type BroadcastListQuery,
  type CreateBroadcastInput,
  type DeliveryListQuery,
  type MyNotificationsQuery,
  type UpdateNotificationSettingInput,
  type UpdatePreferencesInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext } from '../access/access-context.js';
import { Access, AuthenticatedOnly, CurrentUser, RequirePermission, type AuthenticatedUser } from '../access/access.decorators.js';
import { NotificationsService } from './notifications.service.js';

const uuid = new ParseUUIDPipe();
const orgOf = (user: AuthenticatedUser) => {
  if (!user.organizationId) throw new BadRequestException('Notifications belong to an organization.');
  return user.organizationId;
};

/** The signed-in user's own inbox and preferences. */
@ApiTags('Notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @AuthenticatedOnly()
  mine(@CurrentUser() user: AuthenticatedUser, @ZodQuery(myNotificationsQuerySchema) q: MyNotificationsQuery) {
    return this.notifications.mine(user, q);
  }

  @Get('unread-count')
  @AuthenticatedOnly()
  unread(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.unreadCount(user);
  }

  @Get('preferences')
  @AuthenticatedOnly()
  preferences(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.preferences(user);
  }

  @Put('preferences')
  @AuthenticatedOnly()
  updatePreferences(@CurrentUser() user: AuthenticatedUser, @ZodBody(updatePreferencesSchema) body: UpdatePreferencesInput) {
    return this.notifications.updatePreferences(user, body);
  }

  @Post('read-all')
  @HttpCode(200)
  @AuthenticatedOnly()
  readAll(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.markAllRead(user);
  }

  @Post(':id/read')
  @HttpCode(200)
  @AuthenticatedOnly()
  read(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.notifications.markRead(user, id);
  }
}

/** Organization-wide channel switches and wording. */
@ApiTags('Notifications')
@Controller('notification-settings')
export class NotificationSettingsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission('notifications:configure', 'organization')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.settings(orgOf(user));
  }

  @Put(':event/:channel')
  @RequirePermission('notifications:configure', 'organization')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('event') event: string,
    @Param('channel') channel: string,
    @ZodBody(updateNotificationSettingSchema) body: UpdateNotificationSettingInput,
  ) {
    if (!(NOTIFICATION_EVENTS as readonly string[]).includes(event)) throw new BadRequestException('Unknown notification event.');
    if (!(NOTIFICATION_CHANNELS as readonly string[]).includes(channel)) throw new BadRequestException('Unknown channel.');
    return this.notifications.updateSetting(orgOf(user), user, event as NotificationEvent, channel as NotificationChannel, body);
  }
}

/** Delivery tracking (addresses masked). */
@ApiTags('Notifications')
@Controller('notification-deliveries')
export class NotificationDeliveriesController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission('notifications:view')
  list(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(deliveryListQuerySchema) q: DeliveryListQuery) {
    return this.notifications.deliveries(access, orgOf(user), q);
  }
}

/** Announcements to roles and guardians, now or scheduled. */
@ApiTags('Notifications')
@Controller('notification-broadcasts')
export class NotificationBroadcastsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission('notifications:view')
  list(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(broadcastListQuerySchema) q: BroadcastListQuery) {
    return this.notifications.broadcasts(access, orgOf(user), q);
  }

  @Get('options')
  @RequirePermission('notifications:create')
  options(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.broadcastOptions(orgOf(user));
  }

  @Post()
  @RequirePermission('notifications:create')
  create(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(createBroadcastSchema) body: CreateBroadcastInput) {
    return this.notifications.createBroadcast(access, orgOf(user), user, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('notifications:create')
  cancel(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.notifications.cancelBroadcast(access, orgOf(user), id);
  }
}
