import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import { NotificationChannels } from './channels.js';
import { NotificationsService } from './notifications.service.js';

const MAX_ATTEMPTS = 3;
const STUCK_AFTER_MS = 10 * 60_000;

/**
 * Sends queued deliveries and due announcements. Runs in-process on a timer (and right after new
 * messages are queued). Every item is claimed with a conditional update, so several API instances
 * never send the same message twice. Failed sends are retried with back-off (1, 2, 4 minutes),
 * then marked failed; channels that aren't set up are marked "not sent" with the reason.
 */
@Injectable()
export class NotificationDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Notifications');
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private kickTimer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly channels: NotificationChannels,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (this.env.NOTIFICATIONS_DISPATCH_SECONDS <= 0) return;
    this.notifications.onQueued = () => this.kick();
    this.timer = setInterval(() => void this.tick(), this.env.NOTIFICATIONS_DISPATCH_SECONDS * 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.kickTimer) clearTimeout(this.kickTimer);
  }

  /** Send soon after something was queued, without waiting for the next tick. */
  private kick() {
    if (this.kickTimer) return;
    this.kickTimer = setTimeout(() => {
      this.kickTimer = undefined;
      void this.tick();
    }, 500);
    this.kickTimer.unref();
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.sendDueBroadcasts();
      await this.processDue();
    } catch (e) {
      this.logger.error(`Dispatch failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.running = false;
    }
  }

  async sendDueBroadcasts(): Promise<number> {
    const due = await this.prisma.notificationBroadcast.findMany({ where: { status: 'SCHEDULED', scheduledFor: { lte: new Date() } }, select: { id: true }, take: 20 });
    let sent = 0;
    for (const b of due) if (await this.notifications.sendBroadcast(b.id)) sent++;
    return sent;
  }

  /** Send up to `limit` due deliveries; returns how many were attempted. */
  async processDue(limit = 100): Promise<number> {
    const now = new Date();
    // Recover messages left "sending" by a crashed process.
    await this.prisma.notificationDelivery.updateMany({ where: { status: 'SENDING', updatedAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) } }, data: { status: 'QUEUED' } });
    const due = await this.prisma.notificationDelivery.findMany({
      where: { status: 'QUEUED', nextAttemptAt: { lte: now } },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
      select: { id: true, channel: true, recipient: true, subject: true, body: true, attempts: true },
    });
    let attempted = 0;
    for (const d of due) {
      if (d.channel === 'IN_APP') continue;
      const claimed = await this.prisma.notificationDelivery.updateMany({ where: { id: d.id, status: 'QUEUED' }, data: { status: 'SENDING' } });
      if (!claimed.count) continue;
      attempted++;
      const result = await this.channels.send({ channel: d.channel, to: d.recipient, subject: d.subject, body: d.body });
      const attempts = d.attempts + 1;
      if (result.ok) {
        await this.prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: 'SENT', attempts, sentAt: new Date(), provider: result.provider, providerMessageId: result.providerMessageId ?? null, lastError: null } });
      } else if (result.skip) {
        await this.prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: 'SKIPPED', attempts, lastError: result.error } });
      } else if (attempts >= MAX_ATTEMPTS) {
        await this.prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: 'FAILED', attempts, lastError: result.error } });
      } else {
        const backoff = 60_000 * 2 ** (attempts - 1);
        await this.prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: 'QUEUED', attempts, lastError: result.error, nextAttemptAt: new Date(Date.now() + backoff) } });
      }
    }
    return attempted;
  }
}
