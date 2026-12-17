import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  cancelVoucherSchema,
  concessionDecisionSchema,
  concessionListQuerySchema,
  concessionSchema,
  defaulterQuerySchema,
  feeHeadSchema,
  feeStructureListQuerySchema,
  feeStructureSchema,
  feeSummaryQuerySchema,
  generateVouchersSchema,
  journalListQuerySchema,
  journalSchema,
  ledgerAccountSchema,
  listQuerySchema,
  paymentListQuerySchema,
  receivePaymentSchema,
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
  type FeeHeadInput,
  type FeeStructureInput,
  type FeeStructureListQuery,
  type FeeSummaryQuery,
  type GenerateVouchersInput,
  type JournalInput,
  type JournalListQuery,
  type LedgerAccountInput,
  type ListQuery,
  type PaymentListQuery,
  type ReceivePaymentInput,
  type ReverseJournalInput,
  type ReversePaymentInput,
  type TrialBalanceQuery,
  type UpdateFeeHeadInput,
  type UpdateFeeStructureInput,
  type UpdateLedgerAccountInput,
  type VoucherListQuery,
} from '@school/validation';
import { z } from 'zod';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { AccountingService } from './accounting.service.js';
import { ConcessionsService } from './concessions.service.js';
import { FeeReportsService } from './fee-reports.service.js';
import { FeeSetupService } from './fee-setup.service.js';
import { PaymentsService } from './payments.service.js';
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
  ) {}

  @Get()
  @RequirePermission('fees:view')
  list(@Scope() scope: DataScope, @ZodQuery(voucherListQuerySchema) q: VoucherListQuery) {
    return this.vouchers.list(scope, q);
  }

  @Post('generate')
  @RequirePermission('fees:create')
  generate(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(generateVouchersSchema) body: GenerateVouchersInput) {
    return this.vouchers.generate(scope, user.id, body);
  }

  @Get(':id')
  @RequirePermission('fees:view')
  get(@Scope() scope: DataScope, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    return this.vouchers.get(scope, access, id);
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
  constructor(private readonly accounting: AccountingService) {}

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
}
