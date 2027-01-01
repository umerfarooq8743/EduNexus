import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import {
  cancelVoucherSchema,
  concessionDecisionSchema,
  concessionListQuerySchema,
  concessionSchema,
  defaulterQuerySchema,
  expenseSchema,
  feeHeadSchema,
  feeRemindersSchema,
  feeStructureListQuerySchema,
  feeStructureSchema,
  feeSummaryQuerySchema,
  generateVouchersSchema,
  incomeStatementQuerySchema,
  journalListQuerySchema,
  journalSchema,
  ledgerAccountSchema,
  listQuerySchema,
  paymentListQuerySchema,
  payoutDecisionSchema,
  payoutListQuerySchema,
  payoutPaymentSchema,
  payoutReversalSchema,
  receivePaymentSchema,
  refundSchema,
  reverseJournalSchema,
  reversePaymentSchema,
  trialBalanceQuerySchema,
  updateFeeHeadSchema,
  updateFeeStructureSchema,
  updateLedgerAccountSchema,
  voucherListQuerySchema,
  type CancelVoucherInput,
  type ConcessionDecisionInput,
  type ConcessionInput,
  type ConcessionListQuery,
  type DefaulterQuery,
  type ExpenseInput,
  type FeeHeadInput,
  type FeeRemindersInput,
  type FeeStructureInput,
  type FeeStructureListQuery,
  type FeeSummaryQuery,
  type GenerateVouchersInput,
  type IncomeStatementQuery,
  type JournalInput,
  type JournalListQuery,
  type LedgerAccountInput,
  type ListQuery,
  type PaymentListQuery,
  type PayoutDecisionInput,
  type PayoutListQuery,
  type PayoutPaymentInput,
  type PayoutReversalInput,
  type ReceivePaymentInput,
  type RefundInput,
  type ReverseJournalInput,
  type ReversePaymentInput,
  type TrialBalanceQuery,
  type UpdateFeeHeadInput,
  type UpdateFeeStructureInput,
  type UpdateLedgerAccountInput,
  type VoucherListQuery,
  closeBooksSchema,
  reopenBooksSchema,
  voucherPrintQuerySchema,
  type CloseBooksInput,
  type ReopenBooksInput,
  type VoucherPrintQuery,
} from '@school/validation';
import { z } from 'zod';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, CurrentUser, Public, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { AccountingService } from './accounting.service.js';
import { ClosingService } from './closing.service.js';
import { ConcessionsService } from './concessions.service.js';
import { ExpensesService } from './expenses.service.js';
import { FeeReportsService } from './fee-reports.service.js';
import { FeeSetupService } from './fee-setup.service.js';
import { PaymentsService } from './payments.service.js';
import { RefundsService } from './refunds.service.js';
import { FeeRemindersService } from './reminders.service.js';
import { OnlinePaymentsService } from './online-payments.service.js';
import { VouchersService } from './vouchers.service.js';

const uuid = new ParseUUIDPipe();
const campusQuerySchema = z.object({ campusId: z.uuid().optional() });

@ApiTags('Fees')
@Controller('fee-heads')
export class FeeHeadsController {
  constructor(private readonly setup: FeeSetupService) {}

  @Get()
  @RequirePermission('fees:view')
  list(@Scope() scope: DataScope, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.setup.listHeads(scope, q);
  }

  /** Income accounts a fee head can be credited to. */
  @Get('income-accounts')
  @RequirePermission('fees:configure')
  incomeAccounts(@Scope() scope: DataScope) {
    return this.setup.incomeAccounts(scope);
  }

  @Post()
  @RequirePermission('fees:configure')
  create(@Scope() scope: DataScope, @ZodBody(feeHeadSchema) body: FeeHeadInput) {
    return this.setup.createHead(scope, body);
  }

  @Patch(':id')
  @RequirePermission('fees:configure')
  update(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateFeeHeadSchema) body: UpdateFeeHeadInput) {
    return this.setup.updateHead(scope, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('fees:configure')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.setup.removeHead(scope, id);
  }
}

@ApiTags('Fees')
@Controller('fee-structures')
export class FeeStructuresController {
  constructor(private readonly setup: FeeSetupService) {}

  @Get('options')
  @RequirePermission('fees:view')
  options(@Scope() scope: DataScope) {
    return this.setup.options(scope);
  }

  @Get()
  @RequirePermission('fees:view')
  list(@Scope() scope: DataScope, @ZodQuery(feeStructureListQuerySchema) q: FeeStructureListQuery) {
    return this.setup.listStructures(scope, q);
  }

  @Get(':id')
  @RequirePermission('fees:view')
  get(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.setup.getStructure(scope, id);
  }

  @Post()
  @RequirePermission('fees:configure')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(feeStructureSchema) body: FeeStructureInput) {
    return this.setup.createStructure(scope, user.id, body);
  }

  @Patch(':id')
  @RequirePermission('fees:configure')
  update(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateFeeStructureSchema) body: UpdateFeeStructureInput) {
    return this.setup.updateStructure(scope, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('fees:configure')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.setup.removeStructure(scope, id);
  }
}

@ApiTags('Fees')
@Controller('fee-concessions')
export class ConcessionsController {
  constructor(private readonly concessions: ConcessionsService) {}

  @Get()
  @RequirePermission('fee_concessions:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(concessionListQuerySchema) q: ConcessionListQuery) {
    return this.concessions.list(scope, access, user.id, q);
  }

  @Post()
  @RequirePermission('fee_concessions:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(concessionSchema) body: ConcessionInput) {
    return this.concessions.create(scope, user.id, body);
  }

  /** Approve / revoke need `fee_concessions:approve`, reject needs `fee_concessions:reject` (checked per campus). */
  @Post(':id/decision')
  @RequirePermission('fee_concessions:view')
  decide(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @ZodBody(concessionDecisionSchema) body: ConcessionDecisionInput,
  ) {
    return this.concessions.decide(scope, access, user.id, id, body);
  }
}

@ApiTags('Fees')
@Controller('fee-vouchers')
export class FeeVouchersController {
  constructor(
    private readonly vouchers: VouchersService,
    private readonly payments: PaymentsService,
    private readonly refunds: RefundsService,
    private readonly reminders: FeeRemindersService,
    private readonly online: OnlinePaymentsService,
  ) {}

  @Get()
  @RequirePermission('fees:view')
  list(@Scope() scope: DataScope, @ZodQuery(voucherListQuerySchema) q: VoucherListQuery) {
    return this.vouchers.list(scope, q);
  }

  /** One month's vouchers of a campus, class or section, for printing together. */
  @Get('print')
  @RequirePermission('fees:view')
  print(@Scope() scope: DataScope, @ZodQuery(voucherPrintQuerySchema) q: VoucherPrintQuery) {
    return this.vouchers.forPrint(scope, q);
  }

  @Post('generate')
  @RequirePermission('fees:create')
  generate(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(generateVouchersSchema) body: GenerateVouchersInput) {
    return this.vouchers.generate(scope, user.id, body);
  }

  /** Remind guardians of unpaid vouchers (overdue, or due within N days). `dryRun` only counts who would be reached. */
  @Post('reminders')
  @HttpCode(200)
  @RequirePermission('fees:edit')
  remind(@Scope() scope: DataScope, @ZodBody(feeRemindersSchema) body: FeeRemindersInput) {
    return this.reminders.send(scope, body);
  }

  @Get(':id')
  @RequirePermission('fees:view')
  async get(@Scope() scope: DataScope, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    const v = await this.vouchers.get(scope, access, id);
    const collect = access.hasAtCampus('fee_collection:view', v.campusId);
    return {
      ...v,
      // Online payment links belong to fee collection; hidden without its permission.
      paymentLinks: collect ? await this.online.linksFor(v.id) : [],
      onlinePayments: this.online.status(),
      canCreatePaymentLink: v.status !== 'CANCELLED' && v.payableToday > 0 && access.hasAtCampus('fee_collection:create', v.campusId),
    };
  }

  /** A hosted checkout page for the voucher's balance at the configured payment provider (503 when none). */
  @Post(':id/payment-link')
  @RequirePermission('fee_collection:create')
  paymentLink(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.online.createLink(scope, user.id, id);
  }

  @Post(':id/cancel')
  @RequirePermission('fees:delete')
  cancel(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(cancelVoucherSchema) body: CancelVoucherInput) {
    return this.vouchers.cancel(scope, user.id, id, body);
  }

  @Post(':id/payments')
  @RequirePermission('fee_collection:create')
  pay(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(receivePaymentSchema) body: ReceivePaymentInput) {
    return this.payments.receive(scope, user.id, id, body);
  }

  @Post(':id/refunds')
  @RequirePermission('fee_refunds:create')
  refund(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(refundSchema) body: RefundInput) {
    return this.refunds.create(scope, user.id, id, body);
  }
}

@ApiTags('Fees')
@Controller('fee-payments')
export class FeePaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermission('fee_collection:view')
  list(@Scope() scope: DataScope, @ZodQuery(paymentListQuerySchema) q: PaymentListQuery) {
    return this.payments.list(scope, q);
  }

  @Get(':id')
  @RequirePermission('fee_collection:view')
  receipt(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.payments.receipt(scope, id);
  }

  /** Authorized reversal: a new negative receipt; posted payments are never edited or deleted. */
  @Post(':id/reverse')
  @RequirePermission('finance:approve')
  reverse(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(reversePaymentSchema) body: ReversePaymentInput) {
    return this.payments.reverse(scope, user.id, id, body);
  }
}

@ApiTags('Fees')
@Controller('fees')
export class FeeReportsController {
  constructor(private readonly reports: FeeReportsService) {}

  @Get('overview')
  @RequirePermission('fees:view')
  overview(@Scope() scope: DataScope, @ZodQuery(campusQuerySchema) q: z.infer<typeof campusQuerySchema>) {
    return this.reports.overview(scope, q.campusId);
  }

  @Get('defaulters')
  @RequirePermission('fees:view')
  defaulters(@Scope() scope: DataScope, @ZodQuery(defaulterQuerySchema) q: DefaulterQuery) {
    return this.reports.defaulters(scope, q);
  }

  @Get('collections')
  @RequirePermission('fee_collection:view')
  collections(@Scope() scope: DataScope, @ZodQuery(feeSummaryQuerySchema) q: FeeSummaryQuery) {
    return this.reports.collections(scope, q);
  }

  @Get('students/:studentId')
  @RequirePermission('fees:view')
  student(@Scope() scope: DataScope, @Param('studentId', uuid) studentId: string) {
    return this.reports.studentLedger(scope, studentId);
  }
}

@ApiTags('Accounting')
@Controller('finance')
export class AccountingController {
  constructor(
    private readonly accounting: AccountingService,
    private readonly closing: ClosingService,
  ) {}

  @Get('accounts')
  @RequirePermission('finance:view')
  accounts(@Scope() scope: DataScope) {
    return this.accounting.accounts(scope);
  }

  @Post('accounts')
  @RequirePermission('finance:configure')
  createAccount(@Scope() scope: DataScope, @ZodBody(ledgerAccountSchema) body: LedgerAccountInput) {
    return this.accounting.createAccount(scope, body);
  }

  @Patch('accounts/:id')
  @RequirePermission('finance:configure')
  updateAccount(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateLedgerAccountSchema) body: UpdateLedgerAccountInput) {
    return this.accounting.updateAccount(scope, id, body);
  }

  @Get('accounts/:id/ledger')
  @RequirePermission('finance:view')
  accountLedger(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodQuery(journalListQuerySchema) q: JournalListQuery) {
    return this.accounting.accountLedger(scope, id, q);
  }

  @Get('journals')
  @RequirePermission('finance:view')
  journals(@Scope() scope: DataScope, @ZodQuery(journalListQuerySchema) q: JournalListQuery) {
    return this.accounting.journals(scope, q);
  }

  @Get('journals/:id')
  @RequirePermission('finance:view')
  journal(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.accounting.journal(scope, id);
  }

  @Post('journals')
  @RequirePermission('finance:create')
  createJournal(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(journalSchema) body: JournalInput) {
    return this.accounting.createManual(scope, user.id, body);
  }

  @Post('journals/:id/reverse')
  @RequirePermission('finance:approve')
  reverseJournal(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(reverseJournalSchema) body: ReverseJournalInput) {
    return this.accounting.reverseManual(scope, user.id, id, body);
  }

  @Get('trial-balance')
  @RequirePermission('finance:view')
  trialBalance(@Scope() scope: DataScope, @ZodQuery(trialBalanceQuerySchema) q: TrialBalanceQuery) {
    return this.accounting.trialBalance(scope, q);
  }

  @Get('income-statement')
  @RequirePermission('finance:view')
  incomeStatement(@Scope() scope: DataScope, @ZodQuery(incomeStatementQuerySchema) q: IncomeStatementQuery) {
    return this.accounting.incomeStatement(scope, q);
  }

  @Get('balance-sheet')
  @RequirePermission('finance:view')
  balanceSheet(@Scope() scope: DataScope, @ZodQuery(trialBalanceQuerySchema) q: TrialBalanceQuery) {
    return this.accounting.balanceSheet(scope, q);
  }

  @Get('closings')
  @RequirePermission('finance:view')
  closings(@Scope() scope: DataScope, @Access() access: AccessContext) {
    return this.closing.list(scope, access);
  }

  @Get('closings/preview')
  @RequirePermission('finance:approve')
  previewClosing(@Scope() scope: DataScope, @ZodQuery(closeBooksSchema) q: CloseBooksInput) {
    return this.closing.preview(scope, q);
  }

  /** Needs `finance:approve` for the whole organization. */
  @Post('closings')
  @RequirePermission('finance:approve')
  closeBooks(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(closeBooksSchema) body: CloseBooksInput) {
    return this.closing.close(scope, user.id, body);
  }

  @Post('closings/:id/reopen')
  @RequirePermission('finance:approve')
  reopenBooks(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(reopenBooksSchema) body: ReopenBooksInput) {
    return this.closing.reopen(scope, user.id, id, body);
  }
}

@ApiTags('Fees')
@Controller('fee-refunds')
export class FeeRefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  @RequirePermission('fee_refunds:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(payoutListQuerySchema) q: PayoutListQuery) {
    return this.refunds.list(scope, access, user.id, q);
  }

  /** Approving needs `fee_refunds:approve`, rejecting needs `fee_refunds:reject` (checked per campus). */
  @Post(':id/decision')
  @RequirePermission('fee_refunds:view')
  decide(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payoutDecisionSchema) body: PayoutDecisionInput) {
    return this.refunds.decide(scope, access, user.id, id, body);
  }

  @Post(':id/withdraw')
  @RequirePermission('fee_refunds:create')
  withdraw(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.refunds.withdraw(scope, user.id, id);
  }

  @Post(':id/pay')
  @RequirePermission('finance:create')
  pay(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payoutPaymentSchema) body: PayoutPaymentInput) {
    return this.refunds.pay(scope, user.id, id, body);
  }

  @Post(':id/reverse')
  @RequirePermission('finance:approve')
  reverse(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payoutReversalSchema) body: PayoutReversalInput) {
    return this.refunds.reverse(scope, user.id, id, body);
  }
}

@ApiTags('Accounting')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get('options')
  @RequirePermission('expenses:create')
  options(@Scope() scope: DataScope) {
    return this.expenses.options(scope);
  }

  @Get()
  @RequirePermission('expenses:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(payoutListQuerySchema) q: PayoutListQuery) {
    return this.expenses.list(scope, access, user.id, q);
  }

  @Post()
  @RequirePermission('expenses:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(expenseSchema) body: ExpenseInput) {
    return this.expenses.create(scope, user.id, body);
  }

  /** Approving needs `expenses:approve`, rejecting needs `expenses:reject` (checked per campus). */
  @Post(':id/decision')
  @RequirePermission('expenses:view')
  decide(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payoutDecisionSchema) body: PayoutDecisionInput) {
    return this.expenses.decide(scope, access, user.id, id, body);
  }

  @Post(':id/withdraw')
  @RequirePermission('expenses:create')
  withdraw(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.expenses.withdraw(scope, user.id, id);
  }

  @Post(':id/pay')
  @RequirePermission('finance:create')
  pay(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payoutPaymentSchema) body: PayoutPaymentInput) {
    return this.expenses.pay(scope, user.id, id, body);
  }

  @Post(':id/reverse')
  @RequirePermission('finance:approve')
  reverse(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payoutReversalSchema) body: PayoutReversalInput) {
    return this.expenses.reverse(scope, user.id, id, body);
  }
}

@ApiTags('Fees')
@Controller('payment-gateway')
export class PaymentGatewayController {
  constructor(private readonly online: OnlinePaymentsService) {}

  @Get('status')
  @RequirePermission('fee_collection:view')
  status() {
    return this.online.status();
  }

  /** Called by the provider, not by users: no session; trusted only after the signature check on the raw body. */
  @Post('webhooks/:provider')
  @Public()
  @HttpCode(200)
  webhook(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>) {
    return this.online.webhook(provider, req.rawBody, req.headers);
  }
}
