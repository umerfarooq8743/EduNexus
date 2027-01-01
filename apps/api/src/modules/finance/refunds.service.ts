import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ACTIVE_PAYOUT_STATUSES, PAYMENT_METHOD_LABELS, accountForMethod, fromCents, toCents } from '@school/shared';
import type { PayoutDecisionInput, PayoutListQuery, PayoutPaymentInput, PayoutReversalInput, RefundInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { ModuleApprovalsService, type ModuleDecision } from '../workflows/module-approvals.service.js';
import { STUDENT_BRIEF, financeCampuses, orgToday, yearOf } from './finance.helpers.js';
import { LedgerService } from './ledger.service.js';
import { PAYOUT_SELECT, assertCanDecide, assertClaimed, assertPaymentDate, assertTransition, decisionData, paymentData, payoutActions, reversalData } from './payouts.js';

const REFUND_SELECT = {
  ...PAYOUT_SELECT,
  reason: true,
  approvedOn: true,
  student: { select: STUDENT_BRIEF },
  voucher: { select: { id: true, number: true, period: true } },
} as const satisfies Prisma.FeeRefundSelect;

const REFUND_VOUCHER = { voucher: { select: { number: true } } } as const satisfies Prisma.FeeRefundInclude;
type RefundRow = Prisma.FeeRefundGetPayload<{ include: typeof REFUND_VOUCHER }>;

/** Requested, approved and paid refunds on a voucher. They can never add up to more than was paid on it. */
export async function activeRefunds(tx: Prisma.TransactionClient, voucherId: string): Promise<number> {
  const sum = await tx.feeRefund.aggregate({ where: { voucherId, status: { in: [...ACTIVE_PAYOUT_STATUSES] } }, _sum: { amount: true } });
  return sum._sum.amount?.toNumber() ?? 0;
}

/**
 * Returning money to a family (for example after a withdrawal). The voucher and its receipts stay as
 * they are, so the student doesn't owe the money again. To correct a wrong receipt, reverse it instead.
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly approvals: ModuleApprovalsService,
  ) {
    // When the organization attaches a workflow to fee refunds, its last step approves the refund here.
    approvals.register('FEE_REFUND', {
      noun: 'fee refund',
      approve: async (tx, d) => void (await this.applyDecision(tx, await this.pendingRefund(tx, d, 'APPROVED'), d.userId, { decision: 'APPROVED', note: d.note }, ` through ${d.request.number}`)),
      reject: async (tx, d) => void (await this.applyDecision(tx, await this.pendingRefund(tx, d, 'REJECTED'), d.userId, { decision: 'REJECTED', note: d.note }, ` through ${d.request.number}`)),
      cancel: async (tx, d) => void (await this.applyWithdrawal(tx, await this.pendingRefund(tx, d, 'CANCELLED'), `: its approval request ${d.request.number} was cancelled`)),
    });
  }

  async list(scope: DataScope, access: AccessContext, userId: string, q: PayoutListQuery) {
    const where: Prisma.FeeRefundWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: financeCampuses(scope, q.campusId) } },
        q.status ? { status: q.status } : {},
        q.search
          ? {
              OR: [
                { number: { contains: q.search, mode: 'insensitive' } },
                { voucher: { number: { contains: q.search, mode: 'insensitive' } } },
                { student: { admissionNumber: { contains: q.search, mode: 'insensitive' } } },
                { student: { firstName: { contains: q.search, mode: 'insensitive' } } },
                { student: { lastName: { contains: q.search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.feeRefund.findMany({ where, select: REFUND_SELECT, orderBy: orderByFor(q, ['number', 'amount', 'createdAt'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.feeRefund.count({ where }),
    ]);
    const links = await this.approvals.links(this.prisma, 'FEE_REFUND', items.map((r) => r.id));
    return paginated(
      present(
        items.map((r) => {
          const workflow = links.get(r.id) ?? null;
          // While a workflow decides the refund, it is approved there, not here.
          const routed = workflow?.status === 'PENDING' ? { canApprove: false, canReject: false } : {};
          return { ...r, ...payoutActions(access, userId, 'fee_refunds', r), ...routed, workflow };
        }),
      ),
      total,
      q,
    );
  }

  async create(scope: DataScope, userId: string, voucherId: string, input: RefundInput) {
    const v = await this.prisma.feeVoucher.findFirst({
      where: { id: voucherId, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: { id: true, number: true, campusId: true, studentId: true, student: { select: STUDENT_BRIEF } },
    });
    if (!v) throw new NotFoundException('Voucher not found.');
    const today = await orgToday(this.prisma, scope.organizationId);
    const done = await this.prisma.$transaction(async (tx) => {
      // Lock the voucher so two requests, or a request and a payment reversal, can't use the same money.
      const [locked] = await tx.$queryRaw<{ paid: Prisma.Decimal }[]>`SELECT "paid_amount" AS paid FROM "fee_vouchers" WHERE "id" = ${v.id}::uuid FOR UPDATE`;
      const available = fromCents(toCents(Number(locked!.paid)) - toCents(await activeRefunds(tx, v.id)));
      if (available <= 0) throw new ConflictException('There is nothing left to refund on this voucher.');
      if (toCents(input.amount) > toCents(available)) throw new BadRequestException(`The most that can be refunded on this voucher is ${available.toFixed(2)}.`);
      const number = await nextSequenceNumber(tx, scope.organizationId, 'RFD', yearOf(today));
      const r = await tx.feeRefund.create({
        data: { organizationId: scope.organizationId, campusId: v.campusId, number, voucherId: v.id, studentId: v.studentId, amount: input.amount, reason: input.reason, requestedById: userId },
        select: REFUND_SELECT,
      });
      await this.audit.record(
        { action: 'CREATE', module: 'fee_refunds', entityType: 'FeeRefund', entityId: r.id, campusId: v.campusId, summary: `Requested refund ${number}: ${input.amount.toFixed(2)} on voucher ${v.number} for ${v.student.firstName} ${v.student.lastName}` },
        tx,
      );
      const requestId = await this.approvals.start(tx, {
        module: 'FEE_REFUND',
        organizationId: scope.organizationId,
        campusId: v.campusId,
        recordId: r.id,
        requestedById: userId,
        title: `Refund ${number}: ${v.student.firstName} ${v.student.lastName}`,
        details: `${input.reason}\nVoucher ${v.number}`,
        amount: input.amount,
      });
      return { requestId, refund: present({ ...r, workflow: await this.approvals.link(tx, 'FEE_REFUND', r.id) }) };
    });
    this.approvals.announce(done.requestId);
    return done.refund;
  }

  /** Approval makes the refund payable: Dr fee refunds, Cr fee refunds payable. */
  async decide(scope: DataScope, access: AccessContext, userId: string, id: string, input: PayoutDecisionInput) {
    const r = await this.find(scope, id);
    assertCanDecide(access, userId, 'fee_refunds', r, input.decision);
    await this.approvals.assertNotRouted(this.prisma, 'FEE_REFUND', id);
    assertTransition('refund', r.status, input.decision);
    return this.prisma.$transaction((tx) => this.applyDecision(tx, r, userId, input));
  }

  private async applyDecision(tx: Prisma.TransactionClient, r: RefundRow, userId: string, input: PayoutDecisionInput, via = '') {
    const id = r.id;
    const today = await orgToday(tx, r.organizationId);
    const approved = input.decision === 'APPROVED';
    assertClaimed(await tx.feeRefund.updateMany({ where: { id, status: 'PENDING' }, data: { ...decisionData(userId, input), approvedOn: approved ? toDateOnly(today) : null } }));
    if (approved) {
      const acc = await this.ledger.systemAccounts(tx, r.organizationId);
      await this.ledger.post(tx, {
        organizationId: r.organizationId,
        campusId: r.campusId,
        entryDate: today,
        source: 'FEE_REFUND',
        sourceId: id,
        memo: `Refund ${r.number} on voucher ${r.voucher.number}: ${r.reason}`,
        userId,
        lines: [
          { accountId: acc.FEE_REFUNDS, debit: r.amount.toNumber(), credit: 0 },
          { accountId: acc.REFUNDS_PAYABLE, debit: 0, credit: r.amount.toNumber() },
        ],
      });
    }
    await this.audit.record(
      { action: approved ? 'APPROVE' : 'REJECT', module: 'fee_refunds', entityType: 'FeeRefund', entityId: id, campusId: r.campusId, summary: `${approved ? 'Approved' : 'Rejected'} refund ${r.number} (${r.amount.toFixed(2)})${via}${input.note ? `: ${input.note}` : ''}` },
      tx,
    );
    return this.reload(tx, id);
  }

  /** The refund a workflow is finishing (its row is already locked): still pending, and never decided by its requester. */
  private async pendingRefund(tx: Prisma.TransactionClient, d: ModuleDecision, to: 'APPROVED' | 'REJECTED' | 'CANCELLED') {
    const r = await tx.feeRefund.findUniqueOrThrow({ where: { id: d.recordId }, include: REFUND_VOUCHER });
    assertTransition('refund', r.status, to);
    if (to !== 'CANCELLED' && r.requestedById === d.userId) throw new ForbiddenException('You cannot decide your own request.');
    return r;
  }

  async withdraw(scope: DataScope, userId: string, id: string) {
    const r = await this.find(scope, id);
    if (r.requestedById !== userId) throw new ForbiddenException('Only the person who requested this refund can withdraw it.');
    assertTransition('refund', r.status, 'CANCELLED');
    return this.prisma.$transaction(async (tx) => {
      const done = await this.applyWithdrawal(tx, r);
      await this.approvals.cancelForRecord(tx, 'FEE_REFUND', r.id, userId, null);
      return done;
    });
  }

  private async applyWithdrawal(tx: Prisma.TransactionClient, r: RefundRow, why = '') {
    assertClaimed(await tx.feeRefund.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED' } }));
    await this.audit.record({ action: 'CANCEL', module: 'fee_refunds', entityType: 'FeeRefund', entityId: r.id, campusId: r.campusId, summary: `Withdrew refund ${r.number}${why}` }, tx);
    return this.reload(tx, r.id);
  }

  /** Dr fee refunds payable, Cr cash or bank. */
  async pay(scope: DataScope, userId: string, id: string, input: PayoutPaymentInput) {
    const r = await this.find(scope, id);
    assertTransition('refund', r.status, 'PAID');
    assertPaymentDate(input.paidOn, fromDateOnly(r.approvedOn!), await orgToday(this.prisma, scope.organizationId), 'the refund was approved');
    return this.prisma.$transaction(async (tx) => {
      assertClaimed(await tx.feeRefund.updateMany({ where: { id, status: 'APPROVED' }, data: paymentData(userId, input) }));
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: r.campusId,
        entryDate: input.paidOn,
        source: 'FEE_REFUND_PAYMENT',
        sourceId: id,
        memo: `Paid refund ${r.number} on voucher ${r.voucher.number} (${PAYMENT_METHOD_LABELS[input.method]})`,
        userId,
        lines: [
          { accountId: acc.REFUNDS_PAYABLE, debit: r.amount.toNumber(), credit: 0 },
          { accountId: acc[accountForMethod(input.method)], debit: 0, credit: r.amount.toNumber() },
        ],
      });
      await this.audit.record({ action: 'MARK_PAID', module: 'fee_refunds', entityType: 'FeeRefund', entityId: id, campusId: r.campusId, summary: `Paid refund ${r.number}: ${r.amount.toFixed(2)} (${PAYMENT_METHOD_LABELS[input.method]})` }, tx);
      return this.reload(tx, id);
    });
  }

  async reverse(scope: DataScope, userId: string, id: string, input: PayoutReversalInput) {
    const r = await this.find(scope, id);
    assertTransition('refund', r.status, 'REVERSED');
    const today = await orgToday(this.prisma, scope.organizationId);
    return this.prisma.$transaction(async (tx) => {
      assertClaimed(await tx.feeRefund.updateMany({ where: { id, status: r.status }, data: reversalData(userId, input.reason) }));
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: r.campusId,
        entryDate: today,
        source: 'FEE_REFUND_REVERSAL',
        sourceId: id,
        memo: `Reversal of refund ${r.number}: ${input.reason}`,
        userId,
        lines: [
          { accountId: r.paymentMethod ? acc[accountForMethod(r.paymentMethod)] : acc.REFUNDS_PAYABLE, debit: r.amount.toNumber(), credit: 0 },
          { accountId: acc.FEE_REFUNDS, debit: 0, credit: r.amount.toNumber() },
        ],
      });
      await this.audit.record({ action: 'REVERSE', module: 'fee_refunds', entityType: 'FeeRefund', entityId: id, campusId: r.campusId, summary: `Reversed refund ${r.number} (${r.amount.toFixed(2)}): ${input.reason}` }, tx);
      return this.reload(tx, id);
    });
  }

  private async find(scope: DataScope, id: string) {
    const r = await this.prisma.feeRefund.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } }, include: REFUND_VOUCHER });
    if (!r) throw new NotFoundException('Refund not found.');
    return r;
  }
  private async reload(tx: Prisma.TransactionClient, id: string) {
    return present(await tx.feeRefund.findUniqueOrThrow({ where: { id }, select: REFUND_SELECT }));
  }
}
