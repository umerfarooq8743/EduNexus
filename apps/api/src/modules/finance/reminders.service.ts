import { BadRequestException, Injectable } from '@nestjs/common';
import { FEE_REMINDER_COOLDOWN_DAYS, FEE_REMINDER_KIND_LABELS, fromCents, reminderDueWindow, toCents, voucherBalance, type NotificationChannel } from '@school/shared';
import type { FeeRemindersInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { assertCampus, orgToday } from './finance.helpers.js';

/** Reminders sent in one run; a bigger campus is reminded in parts (the cooldown skips those already done). */
const MAX_PER_RUN = 3000;
const OWED = ['UNPAID', 'PARTIALLY_PAID'] as const;

interface GuardianLink {
  studentId: string;
  guardianId: string;
  guardian: { email: string | null; phone: string | null };
}

/**
 * Fee reminders to guardians of students with unpaid vouchers. Each voucher is reminded at most once in
 * three days: vouchers are claimed with a conditional update, so two runs at once can't double-send.
 * The messages go through the notifications module (channels and wording are set there) after commit.
 */
@Injectable()
export class FeeRemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly events: NotificationEvents,
  ) {}

  async send(scope: DataScope, input: FeeRemindersInput) {
    assertCampus(scope, input.campusId);
    const organizationId = scope.organizationId;
    const today = await orgToday(this.prisma, organizationId);
    const window = reminderDueWindow(input.kind, today, input.dueWithinDays);
    const now = new Date();
    const cutoff = new Date(now.getTime() - FEE_REMINDER_COOLDOWN_DAYS * 86_400_000);

    const vouchers = await this.prisma.feeVoucher.findMany({
      where: {
        organizationId,
        campusId: input.campusId,
        status: { in: [...OWED] },
        dueDate: { ...(window.from ? { gte: toDateOnly(window.from) } : {}), lte: toDateOnly(window.to) },
        student: { deletedAt: null },
      },
      select: { id: true, studentId: true, netAmount: true, fineAmount: true, paidAmount: true, lastReminderAt: true },
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
    });
    // The balance includes any late fee already charged on the voucher.
    const owing = vouchers
      .map((v) => ({ ...v, balance: voucherBalance({ netAmount: v.netAmount.toNumber(), fineAmount: v.fineAmount.toNumber(), paidAmount: v.paidAmount.toNumber() }) }))
      .filter((v) => toCents(v.balance) > 0);
    const isRecent = (v: { lastReminderAt: Date | null }) => v.lastReminderAt !== null && v.lastReminderAt > cutoff;
    const candidates = owing.filter((v) => !isRecent(v));

    const channels = await this.notifications.channelsOn(organizationId, 'FEE_REMINDER');
    const reachable = await this.reachableGuardians([...new Set(candidates.map((v) => v.studentId))], channels);
    const toSend = candidates.filter((v) => reachable.has(v.studentId));
    const guardiansOf = (list: readonly { studentId: string }[]) => new Set(list.flatMap((v) => [...(reachable.get(v.studentId) ?? [])])).size;

    const summary = {
      kind: input.kind,
      kindLabel: FEE_REMINDER_KIND_LABELS[input.kind],
      dueFrom: window.from,
      dueTo: window.to,
      /** Owed vouchers in the window that weren't reminded in the last three days. */
      vouchers: candidates.length,
      /** Of those, the ones with at least one guardian who can be reached. */
      toSend: toSend.length,
      students: new Set(toSend.map((v) => v.studentId)).size,
      guardians: guardiansOf(toSend),
      withoutContact: candidates.length - toSend.length,
      recentlyReminded: owing.length - candidates.length,
      balance: fromCents(toSend.reduce((t, v) => t + toCents(v.balance), 0)),
      channels: channels.filter((c) => c !== 'IN_APP'),
    };
    if (input.dryRun || !toSend.length) return { ...summary, sent: 0 };
    if (toSend.length > MAX_PER_RUN) throw new BadRequestException(`Send at most ${MAX_PER_RUN.toLocaleString('en')} reminders at a time.`);

    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.feeVoucher.updateManyAndReturn({
        where: {
          id: { in: toSend.map((v) => v.id) },
          status: { in: [...OWED] },
          OR: [{ lastReminderAt: null }, { lastReminderAt: { lte: cutoff } }],
        } satisfies Prisma.FeeVoucherWhereInput,
        data: { lastReminderAt: now },
        select: { id: true, number: true, studentId: true },
      });
      if (rows.length) {
        const guardians = guardiansOf(rows);
        await this.audit.record(
          {
            action: 'REMIND',
            module: 'fees',
            entityType: 'FeeVoucher',
            campusId: input.campusId,
            summary: `Sent fee reminders (${summary.kindLabel.toLowerCase()}) for ${rows.length} voucher${rows.length === 1 ? '' : 's'} to ${guardians} guardian${guardians === 1 ? '' : 's'}`,
            after: { kind: input.kind, dueFrom: window.from, dueTo: window.to, vouchers: rows.length, guardians, channels: summary.channels, numbers: rows.slice(0, 200).map((r) => r.number) },
          },
          tx,
        );
      }
      return rows;
    });
    if (claimed.length) this.events.fire('Fee reminders', () => this.events.feeReminders(claimed.map((r) => r.id)));
    return { ...summary, sent: claimed.length, guardians: guardiansOf(claimed) };
  }

  /** Guardians per student who receive communication and have an address on a switched-on channel. */
  private async reachableGuardians(studentIds: readonly string[], channels: readonly NotificationChannel[]): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (!studentIds.length || !channels.length) return out;
    const links: GuardianLink[] = await this.prisma.studentGuardian.findMany({
      where: { studentId: { in: [...studentIds] }, receivesCommunication: true },
      select: { studentId: true, guardianId: true, guardian: { select: { email: true, phone: true } } },
    });
    const byEmail = channels.includes('EMAIL');
    const byPhone = channels.includes('SMS') || channels.includes('WHATSAPP');
    for (const l of links) {
      if (!((byEmail && l.guardian.email?.trim()) || (byPhone && l.guardian.phone?.trim()))) continue;
      const set = out.get(l.studentId) ?? new Set<string>();
      set.add(l.guardianId);
      out.set(l.studentId, set);
    }
    return out;
  }
}
