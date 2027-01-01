import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PAYMENT_METHOD_LABELS, accountForMethod, fromCents, lateFeeDue, toCents, voucherBalance, voucherStatusFor } from '@school/shared';
import type { PaymentListQuery, ReceivePaymentInput, ReversePaymentInput } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { STUDENT_BRIEF, financeCampuses, orgToday, yearOf } from './finance.helpers.js';
import { LedgerService } from './ledger.service.js';
import { activeRefunds } from './refunds.service.js';

const PAYMENT_SELECT = {
  id: true,
  campusId: true,
  receiptNumber: true,
  amount: true,
  method: true,
  reference: true,
  paidOn: true,
  note: true,
  reason: true,
  reversalOfId: true,
  createdAt: true,
  voucher: { select: { id: true, number: true, period: true } },
  student: { select: STUDENT_BRIEF },
  receivedBy: { select: { id: true, firstName: true, lastName: true } },
  reversal: { select: { id: true, receiptNumber: true } },
  reversalOf: { select: { id: true, receiptNumber: true } },
} as const satisfies Prisma.FeePaymentSelect;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
  ) {}

  /**
   * Records money received against one voucher. A late fee is charged (once) when the payment date is
   * after the due date. Overpayment is refused. The voucher update is conditional on the amounts read,
   * so two cashiers can't record against the same balance at once.
   */
  async receive(scope: DataScope, userId: string, voucherId: string, input: ReceivePaymentInput) {
    const done = await this.prisma.$transaction((tx) => this.record(tx, { organizationId: scope.organizationId, campusIds: financeCampuses(scope) }, userId, voucherId, input));
    this.events.fire('Payment', () => this.events.paymentReceived(done.id));
    return done;
  }

  /**
   * The payment rules inside the caller's transaction. Online payments confirmed by a provider's webhook
   * use it too, with no signed-in user: `actor` then names the source in the audit trail.
   */
  async record(
    tx: Prisma.TransactionClient,
    where: { organizationId: string; campusIds: readonly string[] },
    userId: string,
    voucherId: string,
    input: ReceivePaymentInput,
    actor?: { organizationId: string; actorUserId: null; actorName: string },
  ) {
    const v = await tx.feeVoucher.findFirst({
      where: { id: voucherId, organizationId: where.organizationId, campusId: { in: [...where.campusIds] } },
      select: { id: true, number: true, campusId: true, studentId: true, status: true, issueDate: true, dueDate: true, netAmount: true, fineAmount: true, paidAmount: true, lateFee: true },
    });
    if (!v) throw new NotFoundException('Voucher not found.');
    if (v.status === 'CANCELLED') throw new ConflictException('This voucher is cancelled.');
    const today = await orgToday(this.prisma, where.organizationId);
    if (input.paidOn > today) throw new BadRequestException('The payment date cannot be in the future.');
    if (input.paidOn < fromDateOnly(v.issueDate)) throw new BadRequestException('The payment date cannot be before the voucher was issued.');

    const fine = lateFeeDue({ dueDate: fromDateOnly(v.dueDate), lateFee: v.lateFee.toNumber(), fineAmount: v.fineAmount.toNumber() }, input.paidOn);
    const amounts = { netAmount: v.netAmount.toNumber(), fineAmount: fromCents(toCents(v.fineAmount.toNumber()) + toCents(fine)), paidAmount: v.paidAmount.toNumber() };
    const balance = voucherBalance(amounts);
    if (balance <= 0) throw new ConflictException('This voucher is already paid in full.');
    if (toCents(input.amount) > toCents(balance)) {
      throw new BadRequestException(`The amount is more than the balance due (${balance.toFixed(2)}${fine ? `, including a late fee of ${fine.toFixed(2)}` : ''}).`);
    }
    const paid = fromCents(toCents(amounts.paidAmount) + toCents(input.amount));
    const status = voucherStatusFor({ ...amounts, paidAmount: paid });

    const updated = await tx.feeVoucher.updateMany({
      where: { id: v.id, status: { not: 'CANCELLED' }, paidAmount: v.paidAmount, fineAmount: v.fineAmount },
      data: { paidAmount: paid, fineAmount: amounts.fineAmount, status },
    });
    if (!updated.count) throw new ConflictException('Another payment was recorded on this voucher just now. Reload and check the balance.');
    const receiptNumber = await nextSequenceNumber(tx, where.organizationId, 'RCT', yearOf(input.paidOn));
    const payment = await tx.feePayment.create({
      data: {
        organizationId: where.organizationId,
        campusId: v.campusId,
        voucherId: v.id,
        studentId: v.studentId,
        receiptNumber,
        amount: input.amount,
        method: input.method,
        reference: input.reference ?? null,
        paidOn: toDateOnly(input.paidOn),
        note: input.note ?? null,
        receivedById: userId,
      },
      select: PAYMENT_SELECT,
    });
    const acc = await this.ledger.systemAccounts(tx, where.organizationId);
    if (fine > 0) {
      await this.ledger.post(tx, {
        organizationId: where.organizationId,
        campusId: v.campusId,
        entryDate: input.paidOn,
        source: 'LATE_FEE',
        sourceId: v.id,
        memo: `Late fee on voucher ${v.number}`,
        userId,
        lines: [
          { accountId: acc.FEE_RECEIVABLE, debit: fine, credit: 0 },
          { accountId: acc.LATE_FEE_INCOME, debit: 0, credit: fine },
        ],
      });
    }
    await this.ledger.post(tx, {
      organizationId: where.organizationId,
      campusId: v.campusId,
      entryDate: input.paidOn,
      source: 'FEE_PAYMENT',
      sourceId: payment.id,
      memo: `Receipt ${receiptNumber} for voucher ${v.number} (${PAYMENT_METHOD_LABELS[input.method]})`,
      userId,
      lines: [
        { accountId: acc[accountForMethod(input.method)], debit: input.amount, credit: 0 },
        { accountId: acc.FEE_RECEIVABLE, debit: 0, credit: input.amount },
      ],
    });
    await this.audit.record(
      {
        action: 'PAYMENT_RECEIVED',
        module: 'fee_collection',
        entityType: 'FeePayment',
        entityId: payment.id,
        campusId: v.campusId,
        summary: `Receipt ${receiptNumber}: ${input.amount.toFixed(2)} (${PAYMENT_METHOD_LABELS[input.method]}) for voucher ${v.number}${fine ? `, late fee ${fine.toFixed(2)} charged` : ''}`,
        ...actor,
      },
      tx,
    );
    return present({ ...payment, voucherStatus: status, voucherBalance: voucherBalance({ ...amounts, paidAmount: paid }), lateFeeCharged: fine });
  }

  /** A reversal is a new, negative receipt; the original stays on record. Needs `finance:approve`. */
  async reverse(scope: DataScope, userId: string, paymentId: string, input: ReversePaymentInput) {
    const p = await this.prisma.feePayment.findFirst({
      where: { id: paymentId, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: {
        id: true,
        receiptNumber: true,
        campusId: true,
        studentId: true,
        amount: true,
        method: true,
        reference: true,
        reversalOfId: true,
        reversal: { select: { id: true } },
        voucher: { select: { id: true, number: true, netAmount: true, fineAmount: true, paidAmount: true } },
      },
    });
    if (!p) throw new NotFoundException('Payment not found.');
    if (p.reversalOfId) throw new ConflictException('This entry is itself a reversal and cannot be reversed.');
    if (p.reversal) throw new ConflictException('This payment has already been reversed.');
    const today = await orgToday(this.prisma, scope.organizationId);
    const amount = p.amount.toNumber();
    const v = p.voucher;
    const amounts = { netAmount: v.netAmount.toNumber(), fineAmount: v.fineAmount.toNumber(), paidAmount: v.paidAmount.toNumber() };
    const paid = fromCents(toCents(amounts.paidAmount) - toCents(amount));
    if (paid < 0) throw new ConflictException('The voucher balance does not allow this reversal.');
    const status = voucherStatusFor({ ...amounts, paidAmount: paid });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.feeVoucher.updateMany({ where: { id: v.id, paidAmount: v.paidAmount }, data: { paidAmount: paid, status } });
        if (!updated.count) throw new ConflictException('The voucher changed just now. Reload and try again.');
        // The update above holds the voucher's row lock, so no refund can be requested in between.
        if (toCents(await activeRefunds(tx, v.id)) > toCents(paid)) {
          throw new ConflictException('Part of this payment is being refunded or has been refunded. Reject or reverse the refund first.');
        }
        const receiptNumber = await nextSequenceNumber(tx, scope.organizationId, 'RCT', yearOf(today));
        const reversal = await tx.feePayment.create({
          data: {
            organizationId: scope.organizationId,
            campusId: p.campusId,
            voucherId: v.id,
            studentId: p.studentId,
            receiptNumber,
            amount: -amount,
            method: p.method,
            reference: p.reference,
            paidOn: toDateOnly(today),
            receivedById: userId,
            reversalOfId: p.id,
            reason: input.reason,
          },
          select: PAYMENT_SELECT,
        });
        const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
        await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: p.campusId,
          entryDate: today,
          source: 'FEE_PAYMENT_REVERSAL',
          sourceId: reversal.id,
          memo: `Reversal ${receiptNumber} of receipt ${p.receiptNumber} (voucher ${v.number}): ${input.reason}`,
          userId,
          lines: [
            { accountId: acc.FEE_RECEIVABLE, debit: amount, credit: 0 },
            { accountId: acc[accountForMethod(p.method)], debit: 0, credit: amount },
          ],
        });
        await this.audit.record(
          { action: 'REVERSE', module: 'fee_collection', entityType: 'FeePayment', entityId: p.id, campusId: p.campusId, summary: `Reversed receipt ${p.receiptNumber} (${amount.toFixed(2)}) as ${receiptNumber}: ${input.reason}` },
          tx,
        );
        return present({ ...reversal, voucherStatus: status, voucherBalance: voucherBalance({ ...amounts, paidAmount: paid }) });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This payment has already been reversed.');
      throw e;
    }
  }

  async list(scope: DataScope, q: PaymentListQuery) {
    const where: Prisma.FeePaymentWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: financeCampuses(scope, q.campusId) } },
        q.method ? { method: q.method } : {},
        q.from ? { paidOn: { gte: toDateOnly(q.from) } } : {},
        q.to ? { paidOn: { lte: toDateOnly(q.to) } } : {},
        q.search
          ? {
              OR: [
                { receiptNumber: { contains: q.search, mode: 'insensitive' } },
                { voucher: { number: { contains: q.search, mode: 'insensitive' } } },
                { student: { admissionNumber: { contains: q.search, mode: 'insensitive' } } },
                { student: { firstName: { contains: q.search, mode: 'insensitive' } } },
                { student: { lastName: { contains: q.search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total, sum] = await Promise.all([
      this.prisma.feePayment.findMany({ where, select: PAYMENT_SELECT, orderBy: orderByFor(q, ['paidOn', 'receiptNumber', 'amount', 'createdAt'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.feePayment.count({ where }),
      this.prisma.feePayment.aggregate({ where, _sum: { amount: true } }),
    ]);
    return { ...paginated(present(items), total, q), totalAmount: sum._sum.amount?.toNumber() ?? 0 };
  }

  async receipt(scope: DataScope, id: string) {
    const p = await this.prisma.feePayment.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: {
        ...PAYMENT_SELECT,
        campus: { select: { name: true, address: true, phone: true } },
        voucher: { select: { id: true, number: true, period: true, netAmount: true, fineAmount: true, paidAmount: true, status: true, section: { select: { name: true } }, schoolClass: { select: { name: true } } } },
      },
    });
    if (!p) throw new NotFoundException('Payment not found.');
    const org = await this.prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { name: true, currency: true } });
    const v = p.voucher;
    return present({ ...p, organization: org, voucherBalance: voucherBalance({ netAmount: v.netAmount.toNumber(), fineAmount: v.fineAmount.toNumber(), paidAmount: v.paidAmount.toNumber() }) });
  }
}
