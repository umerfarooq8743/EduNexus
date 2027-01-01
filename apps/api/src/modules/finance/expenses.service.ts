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
import { ModuleApprovalsService, type ModuleDecision } from '../workflows/module-approvals.service.js';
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
    private readonly approvals: ModuleApprovalsService,
  ) {
    // When the organization attaches a workflow to expense requests, its last step approves the expense here.
    approvals.register('EXPENSE', {
      noun: 'expense request',
      approve: async (tx, d) => void (await this.applyDecision(tx, await this.pendingExpense(tx, d, 'APPROVED'), d.userId, { decision: 'APPROVED', note: d.note }, ` through ${d.request.number}`)),
      reject: async (tx, d) => void (await this.applyDecision(tx, await this.pendingExpense(tx, d, 'REJECTED'), d.userId, { decision: 'REJECTED', note: d.note }, ` through ${d.request.number}`)),
      cancel: async (tx, d) => {
        const e = await this.pendingExpense(tx, d, 'CANCELLED');
        assertClaimed(await tx.expense.updateMany({ where: { id: e.id, status: 'PENDING' }, data: { status: 'CANCELLED' } }));
        await this.audit.record({ action: 'CANCEL', module: 'expenses', entityType: 'Expense', entityId: e.id, campusId: e.campusId, summary: `Withdrew expense ${e.number}: its approval request ${d.request.number} was cancelled` }, tx);
      },
    });
  }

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
    const links = await this.approvals.links(this.prisma, 'EXPENSE', items.map((e) => e.id));
    return paginated(
      present(
        items.map((e) => {
          const workflow = links.get(e.id) ?? null;
          // While a workflow decides the expense, it is approved there, not here.
          const routed = workflow?.status === 'PENDING' ? { canApprove: false, canReject: false } : {};
          return { ...e, ...payoutActions(access, userId, 'expenses', e), ...routed, workflow };
        }),
      ),
      total,
      q,
    );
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
    const done = await this.prisma.$transaction(async (tx) => {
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
      const requestId = await this.approvals.start(tx, {
        module: 'EXPENSE',
        organizationId: scope.organizationId,
        campusId: input.campusId,
        recordId: e.id,
        requestedById: userId,
        title: `Expense ${number}: ${input.payee}`,
        details: [input.description, `${account.name}, dated ${input.expenseDate}`, input.billReference ? `Bill ${input.billReference}` : null].filter(Boolean).join('\n'),
        amount: input.amount,
      });
      return { requestId, expense: present(e) };
    });
    this.approvals.announce(done.requestId);
    return done.expense;
  }

  /** Approval records the cost on the expense date: Dr expense account, Cr accounts payable. */
  async decide(scope: DataScope, access: AccessContext, userId: string, id: string, input: PayoutDecisionInput) {
    const e = await this.find(scope, id);
    assertCanDecide(access, userId, 'expenses', e, input.decision);
    await this.approvals.assertNotRouted(this.prisma, 'EXPENSE', id);
    assertTransition('expense', e.status, input.decision);
    return this.prisma.$transaction((tx) => this.applyDecision(tx, e, userId, input));
  }

  private async applyDecision(tx: Prisma.TransactionClient, e: Prisma.ExpenseModel, userId: string, input: PayoutDecisionInput, via = '') {
    const id = e.id;
    assertClaimed(await tx.expense.updateMany({ where: { id, status: 'PENDING' }, data: decisionData(userId, input) }));
    if (input.decision === 'APPROVED') {
      const acc = await this.ledger.systemAccounts(tx, e.organizationId);
      await this.ledger.post(tx, {
        organizationId: e.organizationId,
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
      { action: input.decision === 'APPROVED' ? 'APPROVE' : 'REJECT', module: 'expenses', entityType: 'Expense', entityId: id, campusId: e.campusId, summary: `${input.decision === 'APPROVED' ? 'Approved' : 'Rejected'} expense ${e.number} (${e.amount.toFixed(2)})${via}${input.note ? `: ${input.note}` : ''}` },
      tx,
    );
    return this.reload(tx, id);
  }

  /** The expense a workflow is finishing (its row is already locked): still pending, and never decided by its requester. */
  private async pendingExpense(tx: Prisma.TransactionClient, d: ModuleDecision, to: 'APPROVED' | 'REJECTED' | 'CANCELLED') {
    const e = await tx.expense.findUniqueOrThrow({ where: { id: d.recordId } });
    assertTransition('expense', e.status, to);
    if (to !== 'CANCELLED' && e.requestedById === d.userId) throw new ForbiddenException('You cannot decide your own request.');
    return e;
  }

  async withdraw(scope: DataScope, userId: string, id: string) {
    const e = await this.find(scope, id);
    if (e.requestedById !== userId) throw new ForbiddenException('Only the person who requested this expense can withdraw it.');
    assertTransition('expense', e.status, 'CANCELLED');
    return this.prisma.$transaction(async (tx) => {
      assertClaimed(await tx.expense.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED' } }));
      await this.audit.record({ action: 'CANCEL', module: 'expenses', entityType: 'Expense', entityId: id, campusId: e.campusId, summary: `Withdrew expense ${e.number}` }, tx);
      await this.approvals.cancelForRecord(tx, 'EXPENSE', id, userId, null);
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
