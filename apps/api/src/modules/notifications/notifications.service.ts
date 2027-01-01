import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  NOTIFICATION_EVENT_DEFS,
  NOTIFICATION_EVENTS,
  maskRecipient,
  renderTemplate,
  type NotificationChannel,
  type NotificationEvent,
} from '@school/shared';
import type {
  BroadcastListQuery,
  CreateBroadcastInput,
  DeliveryListQuery,
  MyNotificationsQuery,
  UpdateNotificationSettingInput,
  UpdatePreferencesInput,
} from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationChannels } from './channels.js';

type Outbound = Exclude<NotificationChannel, 'IN_APP'>;
type Vars = Record<string, string | number | null | undefined>;

export interface Contact {
  name: string;
  email?: string | null;
  phone?: string | null;
}
export interface EmitInput {
  organizationId: string;
  campusId?: string | null;
  event: NotificationEvent;
  /** Signed-in users: in-app plus their email/phone, subject to their preferences. */
  userIds?: readonly string[];
  /** People without an account (guardians, applicants): email/SMS/WhatsApp only. */
  contacts?: readonly Contact[];
  vars: Vars;
  link?: string | null;
  /** Announcements carry their own wording and channels. */
  override?: { subject: string; body: string; channels: readonly NotificationChannel[]; broadcastId: string };
}

const NOW = () => new Date();
const unique = <T>(xs: readonly T[]) => [...new Set(xs)];

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  /** Called after new deliveries are queued (the dispatcher wires itself in). */
  onQueued: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly channels: NotificationChannels,
  ) {}

  // ── Raising events ─────────────────────────────────────────────

  /**
   * Queue an event's notifications. Never throws: a notification problem must not undo the business
   * action that raised it, so failures are logged and the caller carries on.
   */
  async emit(input: EmitInput): Promise<{ inApp: number; queued: number }> {
    try {
      return await this.emitUnsafe(input);
    } catch (e) {
      this.logger.error(`Could not queue ${input.event} notifications: ${e instanceof Error ? e.message : String(e)}`);
      return { inApp: 0, queued: 0 };
    }
  }

  private async emitUnsafe(input: EmitInput) {
    const def = NOTIFICATION_EVENT_DEFS[input.event];
    const org = await this.prisma.organization.findUnique({ where: { id: input.organizationId }, select: { name: true } });
    const vars: Vars = { schoolName: org?.name ?? '', ...input.vars };
    const settings = await this.prisma.notificationSetting.findMany({ where: { organizationId: input.organizationId, event: input.event } });
    const setting = new Map(settings.map((s) => [s.channel, s]));
    const enabled = (c: NotificationChannel) =>
      input.override ? input.override.channels.includes(c) : def.channels.includes(c) && (setting.get(c)?.isEnabled ?? def.defaultOn.includes(c));
    const wording = (c: NotificationChannel) => {
      if (input.override) return { subject: input.override.subject, body: input.override.body };
      const s = setting.get(c);
      return { subject: renderTemplate(s?.subject ?? def.subject, vars), body: renderTemplate(s?.body ?? def.body, vars) };
    };

    const userIds = unique(input.userIds ?? []);
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds }, organizationId: input.organizationId, status: 'ACTIVE' },
          select: { id: true, email: true, phone: true, firstName: true, lastName: true, notificationPreferences: { where: { event: input.event } } },
        })
      : [];

    let inApp = 0;
    if (enabled('IN_APP') && users.length) {
      const w = wording('IN_APP');
      const r = await this.prisma.notification.createMany({
        data: users.map((u) => ({ organizationId: input.organizationId, campusId: input.campusId ?? null, userId: u.id, event: input.event, title: w.subject.slice(0, 200), body: w.body, link: input.link ?? null })),
      });
      inApp = r.count;
    }

    const rows: Prisma.NotificationDeliveryCreateManyInput[] = [];
    const seen = new Set<string>();
    const queue = (channel: Outbound, to: string | null | undefined, name: string, userId: string | null) => {
      const address = to?.trim();
      if (!address || !enabled(channel)) return;
      const key = `${channel}:${address.toLowerCase()}`;
      if (seen.has(key)) return; // one message per address, even if two guardians share it
      seen.add(key);
      const w = wording(channel);
      rows.push({
        organizationId: input.organizationId,
        campusId: input.campusId ?? null,
        broadcastId: input.override?.broadcastId ?? null,
        event: input.event,
        channel,
        userId,
        recipientName: name.slice(0, 160),
        recipient: address.slice(0, 254),
        subject: channel === 'EMAIL' ? w.subject.slice(0, 200) : null,
        body: channel === 'EMAIL' ? w.body : `${w.subject === w.body ? '' : `${w.subject}: `}${w.body}`.slice(0, 1600),
      });
    };
    for (const u of users) {
      const optedOut = new Set(u.notificationPreferences.filter((p) => !p.isEnabled).map((p) => p.channel));
      const name = `${u.firstName} ${u.lastName}`;
      if (!optedOut.has('EMAIL')) queue('EMAIL', u.email, name, u.id);
      if (!optedOut.has('SMS')) queue('SMS', u.phone, name, u.id);
      if (!optedOut.has('WHATSAPP')) queue('WHATSAPP', u.phone, name, u.id);
    }
    for (const c of input.contacts ?? []) {
      queue('EMAIL', c.email, c.name, null);
      queue('SMS', c.phone, c.name, null);
      queue('WHATSAPP', c.phone, c.name, null);
    }
    if (rows.length) {
      await this.prisma.notificationDelivery.createMany({ data: rows });
      this.onQueued?.();
    }
    return { inApp, queued: rows.length };
  }

  /** Guardians of these students who receive communication, as contacts. */
  async guardianContacts(studentIds: readonly string[]): Promise<Map<string, Contact[]>> {
    const links = studentIds.length
      ? await this.prisma.studentGuardian.findMany({
          where: { studentId: { in: [...studentIds] }, receivesCommunication: true },
          select: { studentId: true, guardian: { select: { firstName: true, lastName: true, email: true, phone: true } } },
        })
      : [];
    const out = new Map<string, Contact[]>();
    for (const l of links) {
      const list = out.get(l.studentId) ?? [];
      list.push({ name: `${l.guardian.firstName} ${l.guardian.lastName}`, email: l.guardian.email, phone: l.guardian.phone });
      out.set(l.studentId, list);
    }
    return out;
  }

  /** Channels an event currently uses in an organization (its switches, or the defaults). */
  async channelsOn(organizationId: string, event: NotificationEvent): Promise<NotificationChannel[]> {
    const def = NOTIFICATION_EVENT_DEFS[event];
    const settings = await this.prisma.notificationSetting.findMany({ where: { organizationId, event }, select: { channel: true, isEnabled: true } });
    const setting = new Map(settings.map((s) => [s.channel, s.isEnabled]));
    return def.channels.filter((c) => setting.get(c) ?? def.defaultOn.includes(c));
  }

  /** Active users holding a role at a campus (or organization-wide), for "approvers of this step". */
  async usersWithRole(organizationId: string, roleId: string, campusId: string): Promise<string[]> {
    const now = NOW();
    const rows = await this.prisma.userRole.findMany({
      where: {
        roleId,
        revokedAt: null,
        OR: [{ campusId }, { campusId: null }],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
        user: { organizationId, status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    return unique(rows.map((r) => r.userId));
  }

  // ── My inbox and preferences ───────────────────────────────────

  async mine(user: AuthenticatedUser, q: MyNotificationsQuery) {
    const where: Prisma.NotificationWhereInput = { userId: user.id, ...(q.unread ? { readAt: null } : {}) };
    const [items, total, unread] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q), select: { id: true, event: true, title: true, body: true, link: true, readAt: true, createdAt: true } }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    return { ...paginated(items, total, q), unread };
  }

  async unreadCount(user: AuthenticatedUser) {
    return { unread: await this.prisma.notification.count({ where: { userId: user.id, readAt: null } }) };
  }

  async markRead(user: AuthenticatedUser, id: string) {
    const done = await this.prisma.notification.updateMany({ where: { id, userId: user.id, readAt: null }, data: { readAt: NOW() } });
    if (done.count === 0 && !(await this.prisma.notification.findFirst({ where: { id, userId: user.id }, select: { id: true } }))) {
      throw new NotFoundException('Notification not found.');
    }
    return this.unreadCount(user);
  }

  async markAllRead(user: AuthenticatedUser) {
    await this.prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: NOW() } });
    return { unread: 0 };
  }

  /** Every event with the outbound channels it may use and whether the user receives it. */
  async preferences(user: AuthenticatedUser) {
    const saved = await this.prisma.notificationPreference.findMany({ where: { userId: user.id } });
    const off = new Set(saved.filter((p) => !p.isEnabled).map((p) => `${p.event}:${p.channel}`));
    return {
      events: NOTIFICATION_EVENTS.filter((e) => NOTIFICATION_EVENT_DEFS[e].channels.includes('IN_APP')).map((event) => ({
        event,
        channels: NOTIFICATION_EVENT_DEFS[event].channels
          .filter((c): c is Outbound => c !== 'IN_APP')
          .map((channel) => ({ channel, isEnabled: !off.has(`${event}:${channel}`) })),
      })),
    };
  }

  async updatePreferences(user: AuthenticatedUser, input: UpdatePreferencesInput) {
    for (const p of input.preferences) {
      if (!NOTIFICATION_EVENT_DEFS[p.event].channels.includes(p.channel)) throw new BadRequestException(`${NOTIFICATION_EVENT_DEFS[p.event].label} isn't sent by ${p.channel.toLowerCase()}.`);
    }
    await this.prisma.$transaction(
      input.preferences.map((p) =>
        this.prisma.notificationPreference.upsert({
          where: { userId_event_channel: { userId: user.id, event: p.event, channel: p.channel } },
          create: { userId: user.id, event: p.event, channel: p.channel, isEnabled: p.isEnabled },
          update: { isEnabled: p.isEnabled },
        }),
      ),
    );
    return this.preferences(user);
  }

  // ── Organization settings (templates and channel switches) ─────

  async settings(organizationId: string) {
    const rows = await this.prisma.notificationSetting.findMany({ where: { organizationId } });
    const by = new Map(rows.map((r) => [`${r.event}:${r.channel}`, r]));
    return {
      channels: this.channels.status(),
      events: NOTIFICATION_EVENTS.filter((e) => e !== 'ANNOUNCEMENT').map((event) => {
        const def = NOTIFICATION_EVENT_DEFS[event];
        return {
          event,
          label: def.label,
          audience: def.audience,
          variables: def.variables,
          channels: def.channels.map((channel) => {
            const s = by.get(`${event}:${channel}`);
            return {
              channel,
              isEnabled: s?.isEnabled ?? def.defaultOn.includes(channel),
              subject: s?.subject ?? null,
              body: s?.body ?? null,
              defaultSubject: def.subject,
              defaultBody: def.body,
              customized: Boolean(s?.subject || s?.body),
            };
          }),
        };
      }),
    };
  }

  async updateSetting(organizationId: string, user: AuthenticatedUser, event: NotificationEvent, channel: NotificationChannel, input: UpdateNotificationSettingInput) {
    const def = NOTIFICATION_EVENT_DEFS[event];
    if (event === 'ANNOUNCEMENT') throw new BadRequestException('Announcements choose their channels when they are sent.');
    if (!def.channels.includes(channel)) throw new BadRequestException(`${def.label} can’t be sent by this channel.`);
    const unknown = [...`${input.subject ?? ''} ${input.body ?? ''}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!).filter((v) => !def.variables.includes(v));
    if (unknown.length) throw new BadRequestException(`Unknown placeholder: {{${unknown[0]}}}. Available: ${def.variables.map((v) => `{{${v}}}`).join(', ')}.`);
    const before = await this.prisma.notificationSetting.findUnique({ where: { organizationId_event_channel: { organizationId, event, channel } } });
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.notificationSetting.upsert({
        where: { organizationId_event_channel: { organizationId, event, channel } },
        create: { organizationId, event, channel, isEnabled: input.isEnabled, subject: input.subject, body: input.body, updatedById: user.id },
        update: { isEnabled: input.isEnabled, subject: input.subject, body: input.body, updatedById: user.id },
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'notifications',
          entityType: 'NotificationSetting',
          entityId: row.id,
          campusId: null,
          summary: `${input.isEnabled ? 'Turned on' : 'Turned off'} ${channel.toLowerCase().replace('_', '-')} for “${def.label}”${input.subject || input.body ? ' with custom wording' : ''}`,
          before: before ? { isEnabled: before.isEnabled, subject: before.subject, body: before.body } : null,
          after: { isEnabled: row.isEnabled, subject: row.subject, body: row.body },
        },
        tx,
      );
      return row;
    });
    return { event, channel, isEnabled: saved.isEnabled, subject: saved.subject, body: saved.body };
  }

  // ── Delivery log ───────────────────────────────────────────────

  async deliveries(access: AccessContext, organizationId: string, q: DeliveryListQuery) {
    const campusIds = access.campusesWith('notifications:view');
    const orgWide = access.hasOrganizationWide('notifications:view');
    const where: Prisma.NotificationDeliveryWhereInput = {
      organizationId,
      ...(orgWide ? {} : { campusId: { in: campusIds } }),
      ...(q.status ? { status: q.status } : {}),
      ...(q.channel ? { channel: q.channel } : {}),
      ...(q.event ? { event: q.event } : {}),
      ...(q.search ? { OR: [{ recipientName: { contains: q.search, mode: 'insensitive' } }, { subject: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total, counts] = await Promise.all([
      this.prisma.notificationDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(q),
        select: { id: true, event: true, channel: true, recipientName: true, recipient: true, subject: true, body: true, status: true, attempts: true, lastError: true, provider: true, sentAt: true, createdAt: true },
      }),
      this.prisma.notificationDelivery.count({ where }),
      this.prisma.notificationDelivery.groupBy({ by: ['status'], where: { organizationId, ...(orgWide ? {} : { campusId: { in: campusIds } }) }, _count: { _all: true } }),
    ]);
    // Addresses are masked: the log proves delivery without becoming a contact list.
    const items = rows.map((r) => ({ ...r, recipient: maskRecipient(r.recipient) }));
    return { ...paginated(items, total, q), totals: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) };
  }

  // ── Announcements ──────────────────────────────────────────────

  async broadcasts(access: AccessContext, organizationId: string, q: BroadcastListQuery) {
    const orgWide = access.hasOrganizationWide('notifications:view');
    const where: Prisma.NotificationBroadcastWhereInput = { organizationId, ...(orgWide ? {} : { campusId: { in: access.campusesWith('notifications:view') } }) };
    const [items, total] = await Promise.all([
      this.prisma.notificationBroadcast.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(q),
        select: {
          id: true, title: true, body: true, roleIds: true, toGuardians: true, channels: true, scheduledFor: true, status: true, recipientCount: true, sentAt: true, createdAt: true,
          campus: { select: { id: true, name: true } },
          createdBy: { select: { firstName: true, lastName: true } },
        },
      }),
      this.prisma.notificationBroadcast.count({ where }),
    ]);
    const roleIds = unique(items.flatMap((b) => b.roleIds));
    const roles = roleIds.length ? await this.prisma.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } }) : [];
    const roleName = new Map(roles.map((r) => [r.id, r.name]));
    return paginated(
      items.map(({ roleIds: ids, ...b }) => ({ ...b, roles: ids.map((id) => ({ id, name: roleName.get(id) ?? 'Removed role' })) })),
      total,
      q,
    );
  }

  /** Roles an announcement can be addressed to. */
  async broadcastOptions(organizationId: string) {
    const roles = await this.prisma.role.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return { roles };
  }

  async createBroadcast(access: AccessContext, organizationId: string, user: AuthenticatedUser, input: CreateBroadcastInput) {
    if (input.campusId ? !access.hasAtCampus('notifications:create', input.campusId) : !access.hasOrganizationWide('notifications:create')) {
      throw new ForbiddenException(input.campusId ? 'You can’t send announcements for this campus.' : 'Organization-wide announcements need organization-wide access.');
    }
    if (input.toGuardians && input.channels.every((c) => c === 'IN_APP')) throw new BadRequestException('Guardians are reached by email, SMS or WhatsApp; choose one of those.');
    if (input.roleIds.length) {
      const found = await this.prisma.role.count({ where: { id: { in: input.roleIds }, OR: [{ organizationId }, { organizationId: null }] } });
      if (found !== unique(input.roleIds).length) throw new BadRequestException('One of the roles was not found.');
    }
    const scheduledFor = input.scheduledFor ? new Date(input.scheduledFor) : NOW();
    if (input.scheduledFor && scheduledFor.getTime() < Date.now() - 60_000) throw new BadRequestException('Choose a time in the future, or leave it empty to send now.');
    const b = await this.prisma.$transaction(async (tx) => {
      const row = await tx.notificationBroadcast.create({
        data: { organizationId, campusId: input.campusId, title: input.title, body: input.body, roleIds: unique(input.roleIds), toGuardians: input.toGuardians, channels: unique(input.channels), scheduledFor, createdById: user.id },
      });
      await this.audit.record(
        { action: 'CREATE', module: 'notifications', entityType: 'NotificationBroadcast', entityId: row.id, campusId: input.campusId, summary: `${input.scheduledFor ? 'Scheduled' : 'Sent'} the announcement “${input.title}”` },
        tx,
      );
      return row;
    });
    if (!input.scheduledFor) await this.sendBroadcast(b.id);
    return this.prisma.notificationBroadcast.findUniqueOrThrow({ where: { id: b.id }, select: { id: true, status: true, recipientCount: true, scheduledFor: true } });
  }

  async cancelBroadcast(access: AccessContext, organizationId: string, id: string) {
    const b = await this.prisma.notificationBroadcast.findFirst({ where: { id, organizationId } });
    if (!b || (b.campusId ? !access.hasAtCampus('notifications:create', b.campusId) : !access.hasOrganizationWide('notifications:create'))) throw new NotFoundException('Announcement not found.');
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.notificationBroadcast.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'CANCELLED', cancelledAt: NOW() } });
      if (r.count) await this.audit.record({ action: 'CANCEL', module: 'notifications', entityType: 'NotificationBroadcast', entityId: id, campusId: b.campusId, summary: `Cancelled the announcement “${b.title}”` }, tx);
      return r.count;
    });
    if (!done) throw new ConflictException('Only scheduled announcements can be cancelled.');
    return { id, status: 'CANCELLED' as const };
  }

  /** Resolve the audience and queue the messages. Claimed with a conditional update, so it runs once. */
  async sendBroadcast(id: string): Promise<boolean> {
    const claimed = await this.prisma.notificationBroadcast.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'SENDING' } });
    if (!claimed.count) return false;
    const b = await this.prisma.notificationBroadcast.findUniqueOrThrow({ where: { id } });
    const now = NOW();
    const userIds = b.roleIds.length
      ? unique(
          (
            await this.prisma.userRole.findMany({
              where: {
                roleId: { in: b.roleIds },
                revokedAt: null,
                ...(b.campusId ? { OR: [{ campusId: b.campusId }, { campusId: null }] } : {}),
                AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
                user: { organizationId: b.organizationId, status: 'ACTIVE' },
              },
              select: { userId: true },
            })
          ).map((r) => r.userId),
        )
      : [];
    let contacts: Contact[] = [];
    if (b.toGuardians && b.campusId) {
      const students = await this.prisma.student.findMany({ where: { organizationId: b.organizationId, campusId: b.campusId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
      contacts = [...(await this.guardianContacts(students.map((s) => s.id))).values()].flat();
    }
    const r = await this.emit({
      organizationId: b.organizationId,
      campusId: b.campusId,
      event: 'ANNOUNCEMENT',
      userIds,
      contacts,
      vars: { title: b.title, body: b.body },
      link: '/notifications',
      override: { subject: b.title, body: b.body, channels: b.channels, broadcastId: b.id },
    });
    await this.prisma.notificationBroadcast.update({ where: { id }, data: { status: 'SENT', sentAt: NOW(), recipientCount: r.inApp + r.queued } });
    return true;
  }
}
