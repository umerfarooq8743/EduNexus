import { Global, Module, type OnApplicationBootstrap, Logger } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ENV, loadEnv, type Env } from './config/env.js';
import { AllExceptionsFilter } from './common/http-exception.filter.js';
import { PrismaService } from './database/prisma.service.js';
import { AccessGuard } from './modules/access/access.guard.js';
import { AccessService } from './modules/access/access.service.js';
import { AuditController } from './modules/audit/audit.controller.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { MailService } from './modules/auth/mail.service.js';
import { SessionService } from './modules/auth/session.service.js';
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
  ],
  exports: [ENV, PrismaService, AuditService, MailService],
})
class CoreModule {}

@Module({
  imports: [
    CoreModule,
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => [
        { name: 'default', ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE },
      ],
    }),
  ],
  controllers: [
    HealthController,
    AuthController,
    PlatformOrganizationsController,
    OrganizationController,
    CampusesController,
    UsersController,
    RolesController,
    AuditController,
    DashboardController,
    ...MASTER_DATA_DEFINITIONS.map(createCrudController),
  ],
  providers: [
    SessionService,
    AuthService,
    AccessService,
    OrganizationsService,
    CampusesService,
    UsersService,
    RolesService,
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
