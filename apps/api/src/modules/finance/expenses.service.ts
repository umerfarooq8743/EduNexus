import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PAYMENT_METHOD_LABELS, accountForMethod } from '@school/shared';
import type { ExpenseInput, PayoutDecisionInput, PayoutListQuery, PayoutPaymentInput, PayoutReversalInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { assertCampus, financeCampuses, orgToday, yearOf } from './finance.helpers.js';
import { LedgerService } from './ledger.service.js';
import { PAYOUT_SELECT, assertCanDecide, assertClaimed, assertPaymentDate, assertTransition, decisionData, paymentData, payoutActions, reversalData } from './payouts.js';

const EXPENSE_SELECT = {
  ...PAYOUT_SELECT,
  payee: true,
  description: true,
  billReference: true,
  expenseDate: true,
  account: { select: { id: true, code: true, name: true } },
} as const satisfies Prisma.ExpenseSelect;

/** Payroll, concessions and refunds post to their own accounts, so those can't be chosen for an expense. */
const EXPENSE_ACCOUNTS = { type: 'EXPENSE', isActive: true, OR: [{ systemKey: null }, { systemKey: 'GENERAL_EXPENSE' }] } as const satisfies Prisma.LedgerAccountWhereInput;

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async options(scope: DataScope) {
    await this.ledger.systemAccounts(this.prisma, scope.organizationId);
    const accounts = await this.prisma.ledgerAccount.findMany({ where: { organizationId: scope.organizationId, ...EXPENSE_ACCOUNTS }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
    return { accounts };
  }

  async list(scope: DataScope, access: AccessContext, userId: string, q: PayoutListQuery) {
    const where: Prisma.ExpenseWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: financeCampuses(scope, q.campusId) } },
        q.status ? { status: q.status } : {},
        q.search
          ? {
              OR: [
                { number: { contains: q.search, mode: 'insensitive' } },
                { payee: { contains: q.search, mode: 'insensitive' } },
                { description: { contains: q.search, mode: 'insensitive' } },
                { billReference: { contains: q.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.expense.findMany({ where, select: EXPENSE_SELECT, orderBy: orderByFor(q, ['number', 'expenseDate', 'amount', 'createdAt'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.expense.count({ where }),
    ]);
    return paginated(present(items.map((e) => ({ ...e, ...payoutActions(access, userId, 'expenses', e) }))), total, q);
  }

  async create(scope: DataScope, userId: string, input: ExpenseInput) {
    assertCampus(scope, input.campusId);
    await this.ledger.systemAccounts(this.prisma, scope.organizationId);
    const [account, today] = await Promise.all([
      this.prisma.ledgerAccount.findFirst({ where: { id: input.accountId, organizationId: scope.organizationId, ...EXPENSE_ACCOUNTS }, select: { id: true, name: true } }),
      orgToday(this.prisma, scope.organizationId),
    ]);
    if (!account) throw new BadRequestException('Choose an active expense account.');
    if (input.expenseDate > today) throw new BadRequestException('The expense date cannot be in the future.');
    return this.prisma.$transaction(async (tx) => {
      const number = await nextSequenceNumber(tx, scope.organizationId, 'EXP', yearOf(input.expenseDate));
      const e = await tx.expense.create({
        data: {
          organizationId: scope.organizationId,
          campusId: input.campusId,
          number,
          accountId: account.id,
          payee: input.payee,
          description: input.description,
          billReference: input.billReference ?? null,
          expenseDate: toDateOnly(input.expenseDate),
          amount: input.amount,
          requestedById: userId,
        },
        select: EXPENSE_SELECT,
      });
      await this.audit.record({ action: 'CREATE', module: 'expenses', entityType: 'Expense', entityId: e.id, campusId: input.campusId, summary: `Requested expense ${number}: ${input.amount.toFixed(2)} to ${input.payee} (${account.name})` }, tx);
      return present(e);
    });
  }

  /** Approval records the cost on the expense date: Dr expense account, Cr accounts payable. */
  async decide(scope: DataScope, access: AccessContext, userId: string, id: string, input: PayoutDecisionInput) {
    const e = await this.find(scope, id);
    assertCanDecide(access, userId, 'expenses', e, input.decision);
    assertTransition('expense', e.status, input.decision);
    return this.prisma.$transaction(async (tx) => {
      assertClaimed(await tx.expense.updateMany({ where: { id, status: 'PENDING' }, data: decisionData(userId, input) }));
      if (input.decision === 'APPROVED') {
        const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
        await this.ledger.post(tx, {
          organizationId: scope.organizationId,
          campusId: e.campusId,
          entryDate: fromDateOnly(e.expenseDate),
          source: 'EXPENSE',
          sourceId: id,
          memo: `Expense ${e.number}: ${e.payee}, ${e.description}`,
          userId,
          lines: [
            { accountId: e.accountId, debit: e.amount.toNumber(), credit: 0 },
            { accountId: acc.ACCOUNTS_PAYABLE, debit: 0, credit: e.amount.toNumber() },
          ],
        });
      }
      await this.audit.record(
        { action: input.decision === 'APPROVED' ? 'APPROVE' : 'REJECT', module: 'expenses', entityType: 'Expense', entityId: id, campusId: e.campusId, summary: `${input.decision === 'APPROVED' ? 'Approved' : 'Rejected'} expense ${e.number} (${e.amount.toFixed(2)})${input.note ? `: ${input.note}` : ''}` },
        tx,
      );
      return this.reload(tx, id);
    });
  }

  async withdraw(scope: DataScope, userId: string, id: string) {
    const e = await this.find(scope, id);
    if (e.requestedById !== userId) throw new ForbiddenException('Only the person who requested this expense can withdraw it.');
    assertTransition('expense', e.status, 'CANCELLED');
    return this.prisma.$transaction(async (tx) => {
      assertClaimed(await tx.expense.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED' } }));
      await this.audit.record({ action: 'CANCEL', module: 'expenses', entityType: 'Expense', entityId: id, campusId: e.campusId, summary: `Withdrew expense ${e.number}` }, tx);
      return this.reload(tx, id);
    });
  }

  /** Dr accounts payable, Cr cash or bank. */
  async pay(scope: DataScope, userId: string, id: string, input: PayoutPaymentInput) {
    const e = await this.find(scope, id);
    assertTransition('expense', e.status, 'PAID');
    assertPaymentDate(input.paidOn, fromDateOnly(e.expenseDate), await orgToday(this.prisma, scope.organizationId), 'the expense date');
    return this.prisma.$transaction(async (tx) => {
      assertClaimed(await tx.expense.updateMany({ where: { id, status: 'APPROVED' }, data: paymentData(userId, input) }));
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: e.campusId,
        entryDate: input.paidOn,
        source: 'EXPENSE_PAYMENT',
        sourceId: id,
        memo: `Paid expense ${e.number} to ${e.payee} (${PAYMENT_METHOD_LABELS[input.method]})`,
        userId,
        lines: [
          { accountId: acc.ACCOUNTS_PAYABLE, debit: e.amount.toNumber(), credit: 0 },
          { accountId: acc[accountForMethod(input.method)], debit: 0, credit: e.amount.toNumber() },
        ],
      });
      await this.audit.record({ action: 'MARK_PAID', module: 'expenses', entityType: 'Expense', entityId: id, campusId: e.campusId, summary: `Paid expense ${e.number}: ${e.amount.toFixed(2)} (${PAYMENT_METHOD_LABELS[input.method]})` }, tx);
      return this.reload(tx, id);
    });
  }

  /** Before payment the payable is cleared; after payment the money is recorded as returned. */
  async reverse(scope: DataScope, userId: string, id: string, input: PayoutReversalInput) {
    const e = await this.find(scope, id);
    assertTransition('expense', e.status, 'REVERSED');
    const today = await orgToday(this.prisma, scope.organizationId);
    return this.prisma.$transaction(async (tx) => {
      assertClaimed(await tx.expense.updateMany({ where: { id, status: e.status }, data: reversalData(userId, input.reason) }));
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: e.campusId,
        entryDate: today,
        source: 'EXPENSE_REVERSAL',
        sourceId: id,
        memo: `Reversal of expense ${e.number}: ${input.reason}`,
        userId,
        lines: [
          { accountId: e.paymentMethod ? acc[accountForMethod(e.paymentMethod)] : acc.ACCOUNTS_PAYABLE, debit: e.amount.toNumber(), credit: 0 },
          { accountId: e.accountId, debit: 0, credit: e.amount.toNumber() },
        ],
      });
      await this.audit.record({ action: 'REVERSE', module: 'expenses', entityType: 'Expense', entityId: id, campusId: e.campusId, summary: `Reversed expense ${e.number} (${e.amount.toFixed(2)}): ${input.reason}` }, tx);
      return this.reload(tx, id);
    });
  }

  private async find(scope: DataScope, id: string) {
    const e = await this.prisma.expense.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } } });
    if (!e) throw new NotFoundException('Expense not found.');
    return e;
  }
  private async reload(tx: Prisma.TransactionClient, id: string) {
    return present(await tx.expense.findUniqueOrThrow({ where: { id }, select: EXPENSE_SELECT }));
  }
}
