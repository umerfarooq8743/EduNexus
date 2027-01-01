import { randomUUID } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PAYMENT_PROVIDER_LABELS, fromMinorUnits, periodLabel, toCents, toMinorUnits } from '@school/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { present } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { financeCampuses, orgToday } from './finance.helpers.js';
import { PaymentGateway } from './gateway/payment-gateway.js';
import { GatewayRequestError, WebhookSignatureError, type GatewayEvent, type PaymentGatewayAdapter } from './gateway/types.js';
import { PaymentsService } from './payments.service.js';
import { withBalance } from './vouchers.service.js';

/** Checkout pages stay open this long (Stripe allows at most 24 hours). */
const LINK_HOURS = 23;
/** Links that settle into a payment: an open one, or one we closed that was paid anyway. */
const SETTLEABLE = ['OPEN', 'EXPIRED', 'CANCELLED', 'FAILED'] as const;

export const PAYMENT_LINK_SELECT = {
  id: true,
  provider: true,
  url: true,
  amount: true,
  currency: true,
  status: true,
  expiresAt: true,
  failureReason: true,
  settledAt: true,
  createdAt: true,
  payment: { select: { id: true, receiptNumber: true } },
  createdBy: { select: { firstName: true, lastName: true } },
} as const satisfies Prisma.PaymentLinkSelect;

type Outcome = 'RECORDED' | 'REFUSED' | 'UPDATED' | 'IGNORED';

/**
 * Online fee payments. Staff create a payment link for a voucher's balance; the provider's signed webhook
 * then records an ONLINE payment through `PaymentsService.record`, so the late fee, overpayment refusal,
 * ledger posting and audit rules are exactly those of the cash counter. Webhooks are idempotent by the
 * provider's event id.
 */
@Injectable()
export class OnlinePaymentsService {
  private readonly logger = new Logger('OnlinePayments');

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PaymentGateway,
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
  ) {}

  status() {
    const s = this.gateway.status();
    return { ...s, providerLabel: PAYMENT_PROVIDER_LABELS[s.provider] };
  }

  async createLink(scope: DataScope, userId: string, voucherId: string) {
    const adapter = this.gateway.adapter();
    if (!adapter) throw new ServiceUnavailableException(this.gateway.status().note);
    const v = await this.prisma.feeVoucher.findFirst({
      where: { id: voucherId, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: { id: true, number: true, campusId: true, period: true, status: true, dueDate: true, netAmount: true, fineAmount: true, paidAmount: true, lateFee: true },
    });
    if (!v) throw new NotFoundException('Voucher not found.');
    if (v.status === 'CANCELLED') throw new ConflictException('This voucher is cancelled.');
    const [today, org] = await Promise.all([
      orgToday(this.prisma, scope.organizationId),
      this.prisma.organization.findUniqueOrThrow({ where: { id: scope.organizationId }, select: { name: true, currency: true } }),
    ]);
    const amount = withBalance(v, today).payableToday;
    if (amount <= 0) throw new ConflictException('This voucher is already paid in full.');
    const currency = org.currency.toUpperCase();
    let amountMinor: number;
    try {
      amountMinor = toMinorUnits(amount, currency);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'This amount can’t be paid online.');
    }

    const now = new Date();
    const open = await this.prisma.paymentLink.findFirst({ where: { voucherId: v.id, status: 'OPEN' }, select: { id: true, provider: true, providerSessionId: true, amount: true, expiresAt: true } });
    if (open && open.provider === adapter.provider && open.expiresAt.getTime() > now.getTime() + 10 * 60_000 && toCents(open.amount.toNumber()) === toCents(amount)) {
      return { ...present(await this.prisma.paymentLink.findUniqueOrThrow({ where: { id: open.id }, select: PAYMENT_LINK_SELECT })), reused: true };
    }
    if (open && open.expiresAt > now) {
      // Close the old page first so the family can't pay both. A 4xx means it is no longer open at the provider.
      try {
        await adapter.expireCheckout(open.providerSessionId);
      } catch (e) {
        if (!(e instanceof GatewayRequestError && e.refused)) throw new BadGatewayException('The open payment link couldn’t be closed at the provider. Try again in a moment.');
      }
    }

    const id = randomUUID();
    let session;
    try {
      session = await adapter.createCheckout({
        reference: id,
        amountMinor,
        currency,
        description: `${org.name}: fee voucher ${v.number} (${periodLabel(v.period)})`,
        successUrl: this.gateway.successUrl(),
        cancelUrl: this.gateway.cancelUrl(),
        expiresAt: new Date(now.getTime() + LINK_HOURS * 3_600_000),
      });
    } catch (e) {
      this.logger.warn(`Checkout for voucher ${v.number} failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new BadGatewayException(e instanceof GatewayRequestError ? `The payment provider refused the request (${e.message}).` : 'The payment provider couldn’t be reached.');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (open) await tx.paymentLink.updateMany({ where: { id: open.id, status: 'OPEN' }, data: { status: open.expiresAt > now ? 'CANCELLED' : 'EXPIRED' } });
        const link = await tx.paymentLink.create({
          data: {
            id,
            organizationId: scope.organizationId,
            campusId: v.campusId,
            voucherId: v.id,
            provider: adapter.provider,
            providerSessionId: session.sessionId,
            url: session.url,
            amount,
            currency,
            expiresAt: session.expiresAt,
            createdById: userId,
          },
          select: PAYMENT_LINK_SELECT,
        });
        await this.audit.record(
          { action: 'CREATE', module: 'fee_collection', entityType: 'PaymentLink', entityId: id, campusId: v.campusId, summary: `Created an online payment link (${adapter.label}) for voucher ${v.number}: ${amount.toFixed(2)} ${currency}` },
          tx,
        );
        return { ...present(link), reused: false };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        await adapter.expireCheckout(session.sessionId).catch(() => undefined);
        throw new ConflictException('Someone created a payment link for this voucher just now. Reload the voucher.');
      }
      throw e;
    }
  }

  async linksFor(voucherId: string) {
    return present(await this.prisma.paymentLink.findMany({ where: { voucherId }, select: PAYMENT_LINK_SELECT, orderBy: { createdAt: 'desc' }, take: 10 }));
  }

  /** Signed provider webhook. Anything unverifiable is a 400; a refused payment is still acknowledged (200). */
  async webhook(provider: string, rawBody: Buffer | undefined, headers: Readonly<Record<string, string | string[] | undefined>>) {
    const adapter = this.gateway.webhookAdapter(provider);
    if (!adapter) throw new NotFoundException('Not found.');
    if (!rawBody?.length) throw new BadRequestException('Expected a JSON body.');
    let event: GatewayEvent;
    try {
      event = adapter.parseWebhook(rawBody, headers);
    } catch (e) {
      if (e instanceof WebhookSignatureError) throw new BadRequestException('Invalid webhook signature.');
      throw e;
    }
    const seen = await this.prisma.paymentWebhookEvent.findUnique({ where: { provider_eventId: { provider, eventId: event.eventId } }, select: { outcome: true } });
    if (seen) return { received: true, duplicate: true, outcome: seen.outcome };
    if (event.kind === 'OTHER') return this.log(adapter, event, null, 'IGNORED', 'Event type not used');

    const link = await this.prisma.paymentLink.findUnique({
      where: { provider_providerSessionId: { provider, providerSessionId: event.sessionId } },
      select: { id: true, organizationId: true, campusId: true, voucherId: true, amount: true, currency: true, status: true, createdById: true, voucher: { select: { number: true } } },
    });
    if (!link) return this.log(adapter, event, null, 'IGNORED', 'Unknown checkout session');

    if (event.kind === 'PENDING') return this.log(adapter, event, link.id, 'IGNORED', 'Payment not completed yet');
    if (event.kind === 'EXPIRED' || event.kind === 'FAILED') {
      const status = event.kind === 'EXPIRED' ? ('EXPIRED' as const) : ('FAILED' as const);
      return this.settle(adapter, event, link.id, 'UPDATED', null, async (tx) => {
        await tx.paymentLink.updateMany({ where: { id: link.id, status: 'OPEN' }, data: { status, ...(status === 'FAILED' ? { failureReason: 'The payment failed at the provider.' } : {}) } });
      });
    }

    const paid = event;
    if (paid.kind !== 'PAID') return this.log(adapter, event, link.id, 'IGNORED', 'Event type not used');
    if (link.status === 'PAID' || link.status === 'REFUSED') return this.log(adapter, event, link.id, 'IGNORED', 'Link already settled');
    if (paid.reference && paid.reference !== link.id) return this.refuse(adapter, event, link, 'The provider reported a different payment link reference.');
    const expectedMinor = toMinorUnits(link.amount.toNumber(), link.currency);
    if (paid.currency !== link.currency || paid.amountMinor !== expectedMinor) {
      return this.refuse(adapter, event, link, `${fromMinorUnits(paid.amountMinor, paid.currency || link.currency).toFixed(2)} ${paid.currency || '?'} was paid, but the link was for ${link.amount.toFixed(2)} ${link.currency}.`);
    }
    const today = await orgToday(this.prisma, link.organizationId);
    let paymentId: string | null = null;
    try {
      const result = await this.settle(adapter, event, link.id, 'RECORDED', null, async (tx) => {
        const payment = await this.payments.record(
          tx,
          { organizationId: link.organizationId, campusIds: [link.campusId] },
          link.createdById,
          link.voucherId,
          { amount: link.amount.toNumber(), method: 'ONLINE', reference: (paid.providerReference ?? paid.sessionId).slice(0, 80), paidOn: today, note: `Paid online (${adapter.label})` },
          { organizationId: link.organizationId, actorUserId: null, actorName: `Online payment (${adapter.label})` },
        );
        const claimed = await tx.paymentLink.updateMany({
          where: { id: link.id, status: { in: [...SETTLEABLE] } },
          data: { status: 'PAID', paymentId: payment.id, providerReference: paid.providerReference, settledAt: new Date(), failureReason: null },
        });
        if (!claimed.count) throw new ConflictException('This payment link was settled just now.');
        paymentId = payment.id;
      });
      if (paymentId) {
        const id = paymentId;
        this.events.fire('Payment', () => this.events.paymentReceived(id));
      }
      return result;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { received: true, duplicate: true };
      // The school's rules refused it (for example, the voucher was paid at the counter meanwhile): the money
      // stays with the provider and staff refund it there. Acknowledge, so the provider stops retrying.
      if (e instanceof HttpException && e.getStatus() < 500) return this.refuse(adapter, event, link, e.message);
      throw e;
    }
  }

  private async refuse(adapter: PaymentGatewayAdapter, event: GatewayEvent, link: { id: string; organizationId: string; campusId: string; voucher: { number: string } }, reason: string) {
    return this.settle(adapter, event, link.id, 'REFUSED', reason, async (tx) => {
      const r = await tx.paymentLink.updateMany({ where: { id: link.id, status: { in: [...SETTLEABLE] } }, data: { status: 'REFUSED', failureReason: reason.slice(0, 500), settledAt: new Date() } });
      if (r.count) {
        await this.audit.record(
          {
            action: 'REJECT',
            module: 'fee_collection',
            entityType: 'PaymentLink',
            entityId: link.id,
            campusId: link.campusId,
            organizationId: link.organizationId,
            actorUserId: null,
            actorName: `Online payment (${adapter.label})`,
            summary: `An online payment for voucher ${link.voucher.number} was not recorded: ${reason}`.slice(0, 500),
          },
          tx,
        );
      }
    });
  }

  /**
   * Writes the event row (unique per provider event id) and the change in one transaction. The link is locked first:
   * the event row's foreign key takes a share lock on it that settling the link would otherwise wait on, so two
   * events for one link at once deadlocked (one got a 500) instead of running one after the other.
   */
  private async settle(adapter: PaymentGatewayAdapter, event: GatewayEvent, linkId: string | null, outcome: Outcome, detail: string | null, work: (tx: Prisma.TransactionClient) => Promise<void>) {
    try {
      await this.prisma.$transaction(async (tx) => {
        if (linkId) await tx.$executeRaw`SELECT 1 FROM payment_links WHERE id = ${linkId}::uuid FOR UPDATE`;
        await tx.paymentWebhookEvent.create({ data: { provider: adapter.provider, eventId: event.eventId, eventType: event.eventType.slice(0, 100), paymentLinkId: linkId, outcome, detail: detail?.slice(0, 500) ?? null } });
        await work(tx);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && outcome !== 'RECORDED') return { received: true, duplicate: true };
      throw e;
    }
    return { received: true, outcome };
  }

  private log(adapter: PaymentGatewayAdapter, event: GatewayEvent, linkId: string | null, outcome: Outcome, detail: string) {
    return this.settle(adapter, event, linkId, outcome, detail, () => Promise.resolve());
  }
}
