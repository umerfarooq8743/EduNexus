import { Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  cancelLeaveSchema,
  employeeListQuerySchema,
  employeeSchema,
  employeeStatusSchema,
  leaveBalanceQuerySchema,
  leaveDecisionSchema,
  leaveListQuerySchema,
  leaveRequestSchema,
  leaveTypeSchema,
  listQuerySchema,
  markStaffAttendanceSchema,
  payComponentSchema,
  payrollListQuerySchema,
  payrollPaySchema,
  payrollReverseSchema,
  payrollRunSchema,
  salarySchema,
  staffAttendanceReportQuerySchema,
  staffRegisterQuerySchema,
  updateEmployeeSchema,
  updateLeaveTypeSchema,
  updatePayComponentSchema,
  type CancelLeaveInput,
  type EmployeeInput,
  type EmployeeListQuery,
  type EmployeeStatusInput,
  type LeaveBalanceQuery,
  type LeaveDecisionInput,
  type LeaveListQuery,
  type LeaveRequestInput,
  type LeaveTypeInput,
  type ListQuery,
  type MarkStaffAttendanceInput,
  type PayComponentInput,
  type PayrollListQuery,
  type PayrollPayInput,
  type PayrollReverseInput,
  type PayrollRunInput,
  type SalaryInput,
  type StaffAttendanceReportQuery,
  type StaffRegisterQuery,
  type UpdateEmployeeInput,
  type UpdateLeaveTypeInput,
  type UpdatePayComponentInput,
  loanRepaymentSchema,
  overtimeListQuerySchema,
  overtimeSchema,
  payrollExportSchema,
  payrollSettingsSchema,
  staffLoanListQuerySchema,
  staffLoanSchema,
  taxTableSchema,
  type LoanRepaymentInput,
  type OvertimeInput,
  type OvertimeListQuery,
  type PayrollExportInput,
  type PayrollSettingsInput,
  type StaffLoanInput,
  type StaffLoanListQuery,
  type TaxTableInput,
  attendanceDeviceListQuerySchema,
  attendanceDeviceSchema,
  leaveEncashmentListQuerySchema,
  leaveEncashmentSchema,
  payrollBonusListQuerySchema,
  payrollBonusSchema,
  punchImportSchema,
  punchListQuerySchema,
  staffClockQuerySchema,
  staffClockSettingsSchema,
  type AttendanceDeviceInput,
  type AttendanceDeviceListQuery,
  type LeaveEncashmentInput,
  type LeaveEncashmentListQuery,
  type PayrollBonusInput,
  type PayrollBonusListQuery,
  type PunchImportInput,
  type PunchListQuery,
  type StaffClockQuery,
  type StaffClockSettingsInput,
} from '@school/validation';
import type { Response } from 'express';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, AuthenticatedOnly, CurrentUser, Public, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { PayrollBonusesService } from './bonuses.service.js';
import { EmployeesService } from './employees.service.js';
import { LeaveEncashmentService } from './encashment.service.js';
import { LeaveService } from './leave.service.js';
import { LoansService } from './loans.service.js';
import { OvertimeService } from './overtime.service.js';
import { PayrollSetupService } from './payroll-setup.service.js';
import { PayrollService } from './payroll.service.js';
import { StaffAttendanceService } from './staff-attendance.service.js';
import { StaffPunchesService } from './staff-punches.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Human resources')
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly payroll: PayrollService,
  ) {}

  @Get('options')
  @RequirePermission('employees:view')
  options(@Scope() scope: DataScope, @Access() access: AccessContext) {
    return this.employees.options(scope, access);
  }

  @Get()
  @RequirePermission('employees:view')
  list(@Scope() scope: DataScope, @ZodQuery(employeeListQuerySchema) q: EmployeeListQuery) {
    return this.employees.list(scope, q);
  }

  @Get(':id')
  @RequirePermission('employees:view')
  get(@Scope() scope: DataScope, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    return this.employees.get(scope, access, id);
  }

  @Post()
  @RequirePermission('employees:create')
  create(@Scope() scope: DataScope, @ZodBody(employeeSchema) body: EmployeeInput) {
    return this.employees.create(scope, body);
  }

  @Patch(':id')
  @RequirePermission('employees:edit')
  update(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateEmployeeSchema) body: UpdateEmployeeInput) {
    return this.employees.update(scope, id, body);
  }

  @Post(':id/status')
  @RequirePermission('employees:edit')
  setStatus(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(employeeStatusSchema) body: EmployeeStatusInput) {
    return this.employees.setStatus(scope, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('employees:delete')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.employees.remove(scope, id);
  }

  /** Salary history is payroll data: it needs payroll permissions, not employee ones. */
  @Get(':id/salaries')
  @RequirePermission('payroll:view')
  salaries(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.payroll.listSalaries(scope, id);
  }

  @Post(':id/salaries')
  @RequirePermission('payroll:edit')
  addSalary(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(salarySchema) body: SalaryInput) {
    return this.payroll.addSalary(scope, user, id, body);
  }

  @Delete(':id/salaries/:salaryId')
  @HttpCode(204)
  @RequirePermission('payroll:edit')
  async removeSalary(@Scope() scope: DataScope, @Param('id', uuid) id: string, @Param('salaryId', uuid) salaryId: string) {
    await this.payroll.removeSalary(scope, id, salaryId);
  }
}

@ApiTags('Human resources')
@Controller('staff-attendance')
export class StaffAttendanceController {
  constructor(private readonly attendance: StaffAttendanceService) {}

  @Get('register')
  @RequirePermission('staff_attendance:view')
  register(@Scope() scope: DataScope, @Access() access: AccessContext, @ZodQuery(staffRegisterQuerySchema) q: StaffRegisterQuery) {
    return this.attendance.register(scope, access, q.campusId, q.date);
  }

  /** Same-day marking needs `staff_attendance:create`; past days also need `staff_attendance:edit`. */
  @Put()
  @RequirePermission('staff_attendance:create')
  mark(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(markStaffAttendanceSchema) body: MarkStaffAttendanceInput) {
    return this.attendance.mark(scope, access, user, body);
  }

  @Get('report')
  @RequirePermission('staff_attendance:view')
  report(@Scope() scope: DataScope, @ZodQuery(staffAttendanceReportQuerySchema) q: StaffAttendanceReportQuery) {
    return this.attendance.report(scope, q);
  }
}

@ApiTags('Human resources')
@Controller('leave-types')
export class LeaveTypesController {
  constructor(private readonly leave: LeaveService) {}

  @Get()
  @RequirePermission('leave:view')
  list(@Scope() scope: DataScope, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.leave.listTypes(scope, q);
  }

  @Post()
  @RequirePermission('leave:configure')
  create(@Scope() scope: DataScope, @ZodBody(leaveTypeSchema) body: LeaveTypeInput) {
    return this.leave.createType(scope, body);
  }

  @Patch(':id')
  @RequirePermission('leave:configure')
  update(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateLeaveTypeSchema) body: UpdateLeaveTypeInput) {
    return this.leave.updateType(scope, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('leave:configure')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.leave.removeType(scope, id);
  }
}

@ApiTags('Human resources')
@Controller('leave-requests')
export class LeaveRequestsController {
  constructor(private readonly leave: LeaveService) {}

  /** HR staff see their campuses' requests; everyone sees their own. */
  @Get()
  @RequirePermission('leave:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(leaveListQuerySchema) q: LeaveListQuery) {
    return this.leave.list(scope, access, user, q);
  }

  @Get('balances')
  @RequirePermission('leave:view')
  balances(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodQuery(leaveBalanceQuerySchema) q: LeaveBalanceQuery) {
    return this.leave.balances(scope, user, q);
  }

  /** Without `employeeId` the request is for the signed-in employee; for someone else, full campus scope is needed. */
  @Post()
  @RequirePermission('leave:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(leaveRequestSchema) body: LeaveRequestInput) {
    return this.leave.create(scope, user, body);
  }

  /** Approving needs `leave:approve`, rejecting `leave:reject` at the employee's campus; never for your own leave. */
  @Post(':id/decision')
  @RequirePermission('leave:view')
  decide(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @ZodBody(leaveDecisionSchema) body: LeaveDecisionInput,
  ) {
    return this.leave.decide(scope, access, user, id, body);
  }

  @Post(':id/cancel')
  @RequirePermission('leave:view')
  cancel(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(cancelLeaveSchema) body: CancelLeaveInput) {
    return this.leave.cancel(scope, access, user, id, body);
  }
}

@ApiTags('Payroll')
@Controller('pay-components')
export class PayComponentsController {
  constructor(private readonly payroll: PayrollService) {}

  @Get()
  @RequirePermission('payroll:view')
  list(@Scope() scope: DataScope, @ZodQuery(listQuerySchema) q: ListQuery) {
    return this.payroll.listComponents(scope, q);
  }

  @Post()
  @RequirePermission('payroll:configure')
  create(@Scope() scope: DataScope, @ZodBody(payComponentSchema) body: PayComponentInput) {
    return this.payroll.createComponent(scope, body);
  }

  @Patch(':id')
  @RequirePermission('payroll:configure')
  update(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updatePayComponentSchema) body: UpdatePayComponentInput) {
    return this.payroll.updateComponent(scope, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('payroll:configure')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.payroll.removeComponent(scope, id);
  }
}

@ApiTags('Payroll')
@Controller('payroll-runs')
export class PayrollRunsController {
  constructor(private readonly payroll: PayrollService) {}

  @Get()
  @RequirePermission('payroll:view')
  list(@Scope() scope: DataScope, @ZodQuery(payrollListQuerySchema) q: PayrollListQuery) {
    return this.payroll.listRuns(scope, q);
  }

  @Post()
  @RequirePermission('payroll:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(payrollRunSchema) body: PayrollRunInput) {
    return this.payroll.createRun(scope, user, body);
  }

  @Get(':id')
  @RequirePermission('payroll:view')
  get(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.payroll.getRun(scope, access, user, id);
  }

  @Get(':id/payslips')
  @RequirePermission('payroll:view')
  payslips(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.payroll.payslipsForPrint(scope, id);
  }

  @Post(':id/recalculate')
  @RequirePermission('payroll:edit')
  recalculate(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.payroll.recalculate(scope, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('payroll:edit')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.payroll.removeRun(scope, id);
  }

  /** Finalizing posts the payroll journal; it needs `payroll:approve` and someone other than the preparer. */
  @Post(':id/finalize')
  @RequirePermission('payroll:approve')
  finalize(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.payroll.finalize(scope, user, id);
  }

  @Post(':id/pay')
  @RequirePermission('payroll:approve')
  pay(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payrollPaySchema) body: PayrollPayInput) {
    return this.payroll.pay(scope, user, id, body);
  }

  @Post(':id/reverse')
  @RequirePermission('payroll:approve')
  reverse(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payrollReverseSchema) body: PayrollReverseInput) {
    return this.payroll.reverse(scope, user, id, body);
  }

  /** CSV of a finalized payroll: the bank transfer file or the full register. */
  @Post(':id/export')
  @HttpCode(200)
  @RequirePermission('payroll:export')
  async export(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(payrollExportSchema) body: PayrollExportInput, @Res({ passthrough: true }) res: Response) {
    const { filename, csv } = await this.payroll.exportRun(scope, id, body);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    return csv;
  }
}

/**
 * Payslips: payroll staff see those of their campuses; every employee sees their own from finalized payrolls.
 * Both routes check access in the service, so they only require a signed-in organization user.
 */
@ApiTags('Payroll')
@Controller('payslips')
export class PayslipsController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('mine')
  @AuthenticatedOnly()
  mine(@CurrentUser() user: AuthenticatedUser) {
    if (!user.organizationId) throw new ForbiddenException('Payslips belong to an organization.');
    return this.payroll.myPayslips(user.organizationId, user);
  }

  @Get(':id')
  @AuthenticatedOnly()
  get(@Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    if (!user.organizationId) throw new ForbiddenException('Payslips belong to an organization.');
    return this.payroll.payslip(access.resolveScope('payroll:view', undefined), user.organizationId, user, id);
  }
}

@ApiTags('Human resources')
@Controller('overtime')
export class OvertimeController {
  constructor(private readonly overtime: OvertimeService) {}

  @Get()
  @RequirePermission('staff_attendance:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(overtimeListQuerySchema) q: OvertimeListQuery) {
    return this.overtime.list(scope, access, user, q);
  }

  @Post()
  @RequirePermission('staff_attendance:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(overtimeSchema) body: OvertimeInput) {
    return this.overtime.create(scope, user, body);
  }

  /** Approving needs `staff_attendance:approve`, rejecting `staff_attendance:reject`; never by who recorded or worked it. */
  @Post(':id/decision')
  @RequirePermission('staff_attendance:view')
  decide(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(leaveDecisionSchema) body: LeaveDecisionInput) {
    return this.overtime.decide(scope, access, user, id, body);
  }

  @Post(':id/cancel')
  @RequirePermission('staff_attendance:view')
  cancel(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.overtime.cancel(scope, access, user, id);
  }
}

@ApiTags('Payroll')
@Controller('staff-loans')
export class StaffLoansController {
  constructor(private readonly loans: LoansService) {}

  @Get()
  @RequirePermission('payroll:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(staffLoanListQuerySchema) q: StaffLoanListQuery) {
    return this.loans.list(scope, access, user, q);
  }

  @Post()
  @RequirePermission('payroll:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(staffLoanSchema) body: StaffLoanInput) {
    return this.loans.create(scope, user, body);
  }

  /** Approving needs `payroll:approve`, rejecting `payroll:reject`; never by the requester or the borrower. */
  @Post(':id/decision')
  @RequirePermission('payroll:view')
  decide(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(leaveDecisionSchema) body: LeaveDecisionInput) {
    return this.loans.decide(scope, access, user, id, body);
  }

  @Post(':id/cancel')
  @RequirePermission('payroll:create')
  cancel(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.loans.cancel(scope, user, id);
  }

  @Post(':id/pay-out')
  @RequirePermission('payroll:approve')
  payOut(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(payrollPaySchema) body: PayrollPayInput) {
    return this.loans.payOut(scope, user, id, body);
  }

  @Post(':id/repayments')
  @RequirePermission('payroll:approve')
  repay(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(loanRepaymentSchema) body: LoanRepaymentInput) {
    return this.loans.repay(scope, user, id, body);
  }
}

@ApiTags('Payroll')
@Controller('payroll-setup')
export class PayrollSetupController {
  constructor(private readonly setup: PayrollSetupService) {}

  @Get('settings')
  @RequirePermission('payroll:view')
  settings(@Scope() scope: DataScope) {
    return this.setup.settings(scope);
  }

  @Put('settings')
  @RequirePermission('payroll:configure')
  saveSettings(@Scope() scope: DataScope, @ZodBody(payrollSettingsSchema) body: PayrollSettingsInput) {
    return this.setup.saveSettings(scope, body);
  }

  @Get('tax-tables')
  @RequirePermission('payroll:view')
  taxTables(@Scope() scope: DataScope) {
    return this.setup.taxTables(scope);
  }

  @Post('tax-tables')
  @RequirePermission('payroll:configure')
  createTaxTable(@Scope() scope: DataScope, @ZodBody(taxTableSchema) body: TaxTableInput) {
    return this.setup.saveTaxTable(scope, null, body);
  }

  @Put('tax-tables/:id')
  @RequirePermission('payroll:configure')
  updateTaxTable(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(taxTableSchema) body: TaxTableInput) {
    return this.setup.saveTaxTable(scope, id, body);
  }

  @Delete('tax-tables/:id')
  @HttpCode(204)
  @RequirePermission('payroll:configure')
  async removeTaxTable(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.setup.removeTaxTable(scope, id);
  }
}

@ApiTags('Human resources')
@Controller('leave-encashments')
export class LeaveEncashmentsController {
  constructor(private readonly encashments: LeaveEncashmentService) {}

  /** HR staff see their campuses' encashments; everyone sees their own. */
  @Get()
  @RequirePermission('leave:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodQuery(leaveEncashmentListQuerySchema) q: LeaveEncashmentListQuery) {
    return this.encashments.list(scope, access, user, q);
  }

  /** Requested by HR (full campus scope) for an employee. */
  @Post()
  @RequirePermission('leave:create')
  create(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(leaveEncashmentSchema) body: LeaveEncashmentInput) {
    return this.encashments.create(scope, access, user, body);
  }

  /** Approving needs `leave:approve`, rejecting `leave:reject` at the employee's campus; never by the requester or the employee. */
  @Post(':id/decision')
  @RequirePermission('leave:view')
  decide(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(leaveDecisionSchema) body: LeaveDecisionInput) {
    return this.encashments.decide(scope, access, user, id, body);
  }

  /** The requester or an approver, until a finalized payroll has paid it. */
  @Post(':id/cancel')
  @RequirePermission('leave:view')
  cancel(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(cancelLeaveSchema) body: CancelLeaveInput) {
    return this.encashments.cancel(scope, access, user, id, body);
  }
}

@ApiTags('Payroll')
@Controller('payroll-bonuses')
export class PayrollBonusesController {
  constructor(private readonly bonuses: PayrollBonusesService) {}

  @Get()
  @RequirePermission('payroll:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @ZodQuery(payrollBonusListQuerySchema) q: PayrollBonusListQuery) {
    return this.bonuses.list(scope, access, q);
  }

  @Post()
  @RequirePermission('payroll:create')
  create(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(payrollBonusSchema) body: PayrollBonusInput) {
    return this.bonuses.create(scope, user, body);
  }

  /** Only while that month's payroll isn't finalized. */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('payroll:create')
  async remove(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.bonuses.remove(scope, id);
  }
}

@ApiTags('Human resources')
@Controller('staff-attendance')
export class StaffDevicesController {
  constructor(private readonly punches: StaffPunchesService) {}

  @Get('clock-settings')
  @RequirePermission('staff_attendance:view')
  clockSettings(@Scope() scope: DataScope, @Access() access: AccessContext, @ZodQuery(staffClockQuerySchema) q: StaffClockQuery) {
    return this.punches.clockSettings(scope, access, q.campusId);
  }

  @Put('clock-settings')
  @RequirePermission('staff_attendance:configure')
  saveClockSettings(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(staffClockSettingsSchema) body: StaffClockSettingsInput) {
    return this.punches.saveClockSettings(scope, user, body);
  }

  @Get('devices')
  @RequirePermission('staff_attendance:view')
  devices(@Scope() scope: DataScope, @Access() access: AccessContext, @ZodQuery(attendanceDeviceListQuerySchema) q: AttendanceDeviceListQuery) {
    return this.punches.listDevices(scope, access, q);
  }

  /** The response carries the device token once; it can't be shown again. */
  @Post('devices')
  @RequirePermission('staff_attendance:configure')
  registerDevice(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(attendanceDeviceSchema) body: AttendanceDeviceInput) {
    return this.punches.registerDevice(scope, access, user, body);
  }

  @Post('devices/:id/revoke')
  @RequirePermission('staff_attendance:configure')
  revokeDevice(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.punches.revokeDevice(scope, access, user, id);
  }

  @Get('punches')
  @RequirePermission('staff_attendance:view')
  listPunches(@Scope() scope: DataScope, @ZodQuery(punchListQuerySchema) q: PunchListQuery) {
    return this.punches.listPunches(scope, q);
  }

  /** Punches from a device's exported file. They are mostly for past days, so this needs `staff_attendance:edit`. */
  @Post('punches/import')
  @HttpCode(200)
  @RequirePermission('staff_attendance:edit')
  importPunches(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(punchImportSchema) body: PunchImportInput) {
    return this.punches.importPunches(scope, user, body);
  }
}

/**
 * The endpoint devices push punches to. There is no session: the device's own token (`Authorization: Bearer …`)
 * identifies it and its campus. Revoked or unknown tokens get 401; each device is rate-limited.
 */
@ApiTags('Human resources')
@Controller('staff-attendance/devices')
export class DevicePunchesController {
  constructor(private readonly punches: StaffPunchesService) {}

  @Post('punches')
  @HttpCode(200)
  @Public()
  push(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.punches.pushFromDevice(authorization, body);
  }
}
