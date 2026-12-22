import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  allocationListQuerySchema,
  allocationSchema,
  endAllocationSchema,
  routeSchema,
  transportListQuerySchema,
  transportSettingsSchema,
  updateRouteSchema,
  updateVehicleSchema,
  vehicleSchema,
  type AllocationInput,
  type AllocationListQuery,
  type EndAllocationInput,
  type RouteInput,
  type TransportListQuery,
  type TransportSettingsInput,
  type UpdateRouteInput,
  type UpdateVehicleInput,
  type VehicleInput,
} from '@school/validation';
import type { Response } from 'express';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { TransportService } from './transport.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Transport')
@Controller('transport')
export class TransportController {
  constructor(private readonly transport: TransportService) {}

  @Get('settings')
  @RequirePermission('transport:view')
  settings(@Scope() scope: DataScope) {
    return this.transport.settings(scope);
  }

  @Put('settings')
  @RequirePermission('transport:edit')
  saveSettings(@Scope() scope: DataScope, @ZodBody(transportSettingsSchema) body: TransportSettingsInput) {
    return this.transport.saveSettings(scope, body);
  }

  @Get('vehicles')
  @RequirePermission('transport:view')
  vehicles(@Scope() scope: DataScope, @ZodQuery(transportListQuerySchema) q: TransportListQuery) {
    return this.transport.vehicles(scope, q);
  }

  @Post('vehicles')
  @RequirePermission('transport:create')
  createVehicle(@Scope() scope: DataScope, @ZodBody(vehicleSchema) body: VehicleInput) {
    return this.transport.createVehicle(scope, body);
  }

  @Put('vehicles/:id')
  @RequirePermission('transport:edit')
  updateVehicle(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateVehicleSchema) body: UpdateVehicleInput) {
    return this.transport.updateVehicle(scope, id, body);
  }

  @Delete('vehicles/:id')
  @HttpCode(204)
  @RequirePermission('transport:delete')
  async removeVehicle(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.transport.removeVehicle(scope, id);
  }

  @Get('routes')
  @RequirePermission('transport:view')
  routes(@Scope() scope: DataScope, @ZodQuery(transportListQuerySchema) q: TransportListQuery) {
    return this.transport.routes(scope, q);
  }

  @Post('routes')
  @RequirePermission('transport:create')
  createRoute(@Scope() scope: DataScope, @ZodBody(routeSchema) body: RouteInput) {
    return this.transport.createRoute(scope, body);
  }

  @Put('routes/:id')
  @RequirePermission('transport:edit')
  updateRoute(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateRouteSchema) body: UpdateRouteInput) {
    return this.transport.updateRoute(scope, id, body);
  }

  @Delete('routes/:id')
  @HttpCode(204)
  @RequirePermission('transport:delete')
  async removeRoute(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.transport.removeRoute(scope, id);
  }

  /** CSV of the students on a route, for the driver. */
  @Post('routes/:id/export')
  @HttpCode(200)
  @RequirePermission('transport:export')
  async roster(@Scope() scope: DataScope, @Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const { filename, csv } = await this.transport.roster(scope, id);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    return csv;
  }

  @Get('allocations')
  @RequirePermission('transport:view')
  allocations(@Scope() scope: DataScope, @ZodQuery(allocationListQuerySchema) q: AllocationListQuery) {
    return this.transport.allocations(scope, q);
  }

  @Post('allocations')
  @RequirePermission('transport:create')
  allocate(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(allocationSchema) body: AllocationInput) {
    return this.transport.allocate(scope, user.id, body);
  }

  @Post('allocations/:id/end')
  @HttpCode(204)
  @RequirePermission('transport:edit')
  async end(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(endAllocationSchema) body: EndAllocationInput) {
    await this.transport.end(scope, id, body);
  }
}
