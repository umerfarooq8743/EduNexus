import { Global, Module, type OnApplicationBootstrap, Logger } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ENV, loadEnv, type Env } from './config/env.js';
import { AllExceptionsFilter } from './common/http-exception.filter.js';
import { PostgresThrottlerStorage } from './common/postgres-throttler-storage.js';
import { PrismaService } from './database/prisma.service.js';
import { AcademicsController } from './modules/academics/academics.controller.js';
import { AcademicsService } from './modules/academics/academics.service.js';
import { AdmissionsController } from './modules/admissions/admissions.controller.js';
import { AdmissionsService } from './modules/admissions/admissions.service.js';
import { AttendanceController } from './modules/attendance/attendance.controller.js';
import { AttendanceService } from './modules/attendance/attendance.service.js';
import {
  AssignmentsController,
  ExamsController,
  MarksController,
  ReportCardsController,
  TermResultsController,
  ResultsController,
} from './modules/assessment/assessment.controllers.js';
import { AssessmentAccess } from './modules/assessment/assessment.helpers.js';
import { AssignmentsService } from './modules/assessment/assignments.service.js';
import { QuestionBankService } from './modules/assessment/question-bank.service.js';
import { QuizAttemptsService } from './modules/assessment/quiz-attempts.service.js';
import { QuizzesService } from './modules/assessment/quizzes.service.js';
import { QuestionBankController, QuizAttemptsController, QuizzesController } from './modules/assessment/quizzes.controllers.js';
import { AccountingService } from './modules/finance/accounting.service.js';
import { ConcessionsService } from './modules/finance/concessions.service.js';
import { ExpensesService } from './modules/finance/expenses.service.js';
import { FeeReportsService } from './modules/finance/fee-reports.service.js';
import { FeeSetupService } from './modules/finance/fee-setup.service.js';
import {
  AccountingController,
  ConcessionsController,
  FeeHeadsController,
  FeePaymentsController,
  FeeRefundsController,
  ExpensesController,
  FeeReportsController,
  FeeStructuresController,
  FeeVouchersController,
  PaymentGatewayController,
} from './modules/finance/finance.controllers.js';
import { PaymentGateway } from './modules/finance/gateway/payment-gateway.js';
import { OnlinePaymentsService } from './modules/finance/online-payments.service.js';
import { LedgerService } from './modules/finance/ledger.service.js';
import { EmployeesService } from './modules/hr/employees.service.js';
import {
  EmployeesController,
  LeaveRequestsController,
  LeaveTypesController,
  PayComponentsController,
  PayrollRunsController,
  PayslipsController,
  OvertimeController,
  StaffLoansController,
  PayrollSetupController,
  StaffAttendanceController,
  LeaveEncashmentsController,
  PayrollBonusesController,
  StaffDevicesController,
  DevicePunchesController,
} from './modules/hr/hr.controllers.js';
import { LeaveEncashmentService } from './modules/hr/encashment.service.js';
import { PayrollBonusesService } from './modules/hr/bonuses.service.js';
import { StaffPunchesService } from './modules/hr/staff-punches.service.js';
import { LeaveService } from './modules/hr/leave.service.js';
import { LibraryController } from './modules/library/library.controller.js';
import { LibraryService } from './modules/library/library.service.js';
import { TransportController } from './modules/transport/transport.controller.js';
import { TransportService } from './modules/transport/transport.service.js';
import { InventoryController } from './modules/inventory/inventory.controller.js';
import { DepreciationPostingService } from './modules/inventory/depreciation-posting.service.js';
import { InventoryService } from './modules/inventory/inventory.service.js';
import { DocumentsController } from './modules/documents/documents.controller.js';
import { DocumentStorage } from './modules/documents/document-storage.js';
import { DocumentsService } from './modules/documents/documents.service.js';
import { VirusScanner } from './modules/documents/virus-scanner.js';
import { VehicleLocationsService } from './modules/transport/vehicle-locations.service.js';
import { ClosingService } from './modules/finance/closing.service.js';
import { ReportSchedulesService } from './modules/reports/report-schedules.service.js';
import { LoansService } from './modules/hr/loans.service.js';
import { OvertimeService } from './modules/hr/overtime.service.js';
import { PayrollSetupService } from './modules/hr/payroll-setup.service.js';
import { PayrollService } from './modules/hr/payroll.service.js';
import { ApprovalsController, WorkflowsController } from './modules/workflows/workflows.controller.js';
import { WorkflowsService } from './modules/workflows/workflows.service.js';
import { ModuleApprovalsService } from './modules/workflows/module-approvals.service.js';
import { ReportsController } from './modules/reports/reports.controller.js';
import { ReportsService } from './modules/reports/reports.service.js';
import { AnalyticsController } from './modules/analytics/analytics.controller.js';
import { AnalyticsService } from './modules/analytics/analytics.service.js';
import { AiSummaryService } from './modules/analytics/ai-summary.js';
import { CampusComparisonService } from './modules/analytics/campus-comparison.service.js';
import { AnalyticsExportService } from './modules/analytics/analytics-export.service.js';
import { AnalyticsHistoryService } from './modules/analytics/analytics-history.service.js';
import { DashboardTodayService } from './modules/dashboard/dashboard-today.service.js';
import { NotificationChannels } from './modules/notifications/channels.js';
import { NotificationDispatcher } from './modules/notifications/notification-dispatcher.js';
import { NotificationEvents } from './modules/notifications/notification-events.js';
import {
  NotificationBroadcastsController,
  NotificationDeliveriesController,
  NotificationSettingsController,
  NotificationsController,
} from './modules/notifications/notifications.controller.js';
import { NotificationsService } from './modules/notifications/notifications.service.js';
import { TimetableController, TimetableSetupController } from './modules/timetable/timetable.controller.js';
import { TimetableSetupService } from './modules/timetable/timetable-setup.service.js';
import { TimetableService } from './modules/timetable/timetable.service.js';
import { TimetableSolver } from './modules/timetable/timetable-solver.js';
import { StaffAttendanceService } from './modules/hr/staff-attendance.service.js';
import { PaymentsService } from './modules/finance/payments.service.js';
import { RefundsService } from './modules/finance/refunds.service.js';
import { FeeRemindersService } from './modules/finance/reminders.service.js';
import { VouchersService } from './modules/finance/vouchers.service.js';
import { ExamsService } from './modules/assessment/exams.service.js';
import { MarksService } from './modules/assessment/marks.service.js';
import { ResultsService } from './modules/assessment/results.service.js';
import { TermResultsService } from './modules/assessment/term-results.service.js';
import { CoScholasticController } from './modules/assessment/co-scholastic.controller.js';
import { CoScholasticService } from './modules/assessment/co-scholastic.service.js';
import { ReportCardPdfService } from './modules/assessment/report-card-pdf.service.js';
import { AccessGuard } from './modules/access/access.guard.js';
import { AccessService } from './modules/access/access.service.js';
import { RecordScopeService } from './modules/access/record-scope.js';
import { AuditController } from './modules/audit/audit.controller.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { MailService } from './modules/auth/mail.service.js';
import { MfaService } from './modules/auth/mfa.service.js';
import { SessionService } from './modules/auth/session.service.js';
import { TwoStepPolicyController } from './modules/auth/two-step-policy.controller.js';
import { TwoStepPolicyService } from './modules/auth/two-step-policy.service.js';
import { CampusesController } from './modules/campuses/campuses.controller.js';
import { CampusesService } from './modules/campuses/campuses.service.js';
import { DashboardController } from './modules/dashboard/dashboard.controller.js';
import { HealthController } from './modules/health/health.controller.js';
import { createCrudController } from './modules/master-data/crud.js';
import { MASTER_DATA_DEFINITIONS } from './modules/master-data/definitions.js';
import {
  OrganizationController,
  PlatformOrganizationsController,
} from './modules/organizations/organizations.controller.js';
import { OrganizationsService } from './modules/organizations/organizations.service.js';
import {
  syncPermissionCatalog,
  syncSystemRolePermissions,
} from './modules/organizations/provisioning.js';
import { RolesController } from './modules/roles/roles.controller.js';
import { GuardiansService } from './modules/students/guardians.service.js';
import { StudentImportService } from './modules/students/student-import.service.js';
import { GuardiansController, StudentsController } from './modules/students/students.controller.js';
import { StudentsService } from './modules/students/students.service.js';
import { StudentAccountsService } from './modules/students/student-accounts.service.js';
import { RolesService } from './modules/roles/roles.service.js';
import { UsersController } from './modules/users/users.controller.js';
import { UsersService } from './modules/users/users.service.js';

@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: (): Env => loadEnv() },
    PrismaService,
    AuditService,
    MailService,
    PostgresThrottlerStorage,
  ],
  exports: [ENV, PrismaService, AuditService, MailService, PostgresThrottlerStorage],
})
class CoreModule {}

@Module({
  imports: [
    CoreModule,
    ThrottlerModule.forRootAsync({
      inject: [ENV, PostgresThrottlerStorage],
      useFactory: (env: Env, postgres: PostgresThrottlerStorage) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }],
        // Without `storage` the throttler keeps its counters in this process's memory.
        storage: env.RATE_LIMIT_STORE === 'postgres' ? postgres : undefined,
      }),
    }),
  ],
  controllers: [
    HealthController,
    AuthController,
    PlatformOrganizationsController,
    OrganizationController,
    TwoStepPolicyController,
    CampusesController,
    UsersController,
    RolesController,
    AuditController,
    DashboardController,
    AcademicsController,
    StudentsController,
    GuardiansController,
    AdmissionsController,
    AttendanceController,
    ExamsController,
    MarksController,
    ResultsController,
    ReportCardsController,
    TermResultsController,
    CoScholasticController,
    AssignmentsController,
    QuestionBankController,
    QuizzesController,
    QuizAttemptsController,
    FeeHeadsController,
    FeeStructuresController,
    ConcessionsController,
    FeeVouchersController,
    PaymentGatewayController,
    FeePaymentsController,
    FeeRefundsController,
    ExpensesController,
    FeeReportsController,
    AccountingController,
    EmployeesController,
    StaffAttendanceController,
    LeaveTypesController,
    LeaveRequestsController,
    PayComponentsController,
    PayrollRunsController,
    OvertimeController,
    StaffLoansController,
    LeaveEncashmentsController,
    PayrollBonusesController,
    StaffDevicesController,
    DevicePunchesController,
    LibraryController,
    TransportController,
    InventoryController,
    DocumentsController,
    PayrollSetupController,
    PayslipsController,
    TimetableController,
    TimetableSetupController,
    AnalyticsController,
    WorkflowsController,
    ApprovalsController,
    ReportsController,
    NotificationsController,
    NotificationSettingsController,
    NotificationDeliveriesController,
    NotificationBroadcastsController,
    ...MASTER_DATA_DEFINITIONS.map(createCrudController),
  ],
  providers: [
    SessionService,
    MfaService,
    TwoStepPolicyService,
    AuthService,
    AccessService,
    OrganizationsService,
    CampusesService,
    UsersService,
    RolesService,
    RecordScopeService,
    AcademicsService,
    StudentsService,
    StudentAccountsService,
    GuardiansService,
    StudentImportService,
    AdmissionsService,
    AttendanceService,
    AssessmentAccess,
    ExamsService,
    MarksService,
    ResultsService,
    TermResultsService,
    CoScholasticService,
    ReportCardPdfService,
    AssignmentsService,
    QuestionBankService,
    QuizAttemptsService,
    QuizzesService,
    LedgerService,
    FeeSetupService,
    ConcessionsService,
    VouchersService,
    PaymentsService,
    RefundsService,
    FeeRemindersService,
    PaymentGateway,
    OnlinePaymentsService,
    ExpensesService,
    FeeReportsService,
    AccountingService,
    EmployeesService,
    StaffAttendanceService,
    LeaveService,
    PayrollService,
    LoansService,
    OvertimeService,
    PayrollSetupService,
    LeaveEncashmentService,
    PayrollBonusesService,
    StaffPunchesService,
    ClosingService,
    ReportSchedulesService,
    DocumentsService,
    DocumentStorage,
    VirusScanner,
    VehicleLocationsService,
    InventoryService,
    DepreciationPostingService,
    TransportService,
    LibraryService,
    TimetableService,
    TimetableSolver,
    TimetableSetupService,
    AnalyticsService,
    AiSummaryService,
    CampusComparisonService,
    AnalyticsHistoryService,
    AnalyticsExportService,
    DashboardTodayService,
    WorkflowsService,
    ModuleApprovalsService,
    ReportsService,
    NotificationChannels,
    NotificationsService,
    NotificationDispatcher,
    NotificationEvents,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements OnApplicationBootstrap {
  private readonly logger = new Logger('Bootstrap');

  constructor(private readonly prisma: PrismaService) {}

  /** Keep the permission catalog and managed system roles in sync with the code. */
  async onApplicationBootstrap(): Promise<void> {
    await syncPermissionCatalog(this.prisma);
    await syncSystemRolePermissions(this.prisma);
    this.logger.log('Permission catalog and system roles synchronized');
  }
}
