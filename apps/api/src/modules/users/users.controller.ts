import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  inviteUserSchema,
  setUserRolesSchema,
  updateUserSchema,
  userListQuerySchema,
  type InviteUserInput,
  type SetUserRolesInput,
  type UpdateUserInput,
  type UserListQuery,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, RequirePermission, Scope } from '../access/access.decorators.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission('users:view')
  list(@Scope() scope: DataScope, @ZodQuery(userListQuerySchema) q: UserListQuery) {
    return this.users.list(scope, q);
  }

  @Get(':id')
  @RequirePermission('users:view')
  get(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.get(scope, id);
  }

  @Post()
  @RequirePermission('users:create')
  invite(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @ZodBody(inviteUserSchema) body: InviteUserInput,
  ) {
    return this.users.invite(scope, access, body);
  }

  @Post(':id/resend-invitation')
  @HttpCode(204)
  @RequirePermission('users:create')
  async resend(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.users.resendInvitation(scope, access, id);
  }

  @Patch(':id')
  @RequirePermission('users:edit')
  update(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(updateUserSchema) body: UpdateUserInput,
  ) {
    return this.users.update(scope, access, id, body);
  }

  @Post(':id/suspend')
  @RequirePermission('users:manage')
  suspend(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.users.setStatus(scope, access, id, 'suspend');
  }

  @Post(':id/reactivate')
  @RequirePermission('users:manage')
  reactivate(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.users.setStatus(scope, access, id, 'reactivate');
  }

  @Put(':id/roles')
  @RequirePermission('users:manage')
  setRoles(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
    @ZodBody(setUserRolesSchema) body: SetUserRolesInput,
  ) {
    return this.users.setRoles(scope, access, id, body.roleAssignments);
  }

  @Get(':id/role-history')
  @RequirePermission('users:view')
  roleHistory(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.roleHistory(scope, id);
  }

  @Get(':id/login-history')
  @RequirePermission('users:view')
  loginHistory(@Scope() scope: DataScope, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.loginHistory(scope, id);
  }

  @Post(':id/revoke-sessions')
  @RequirePermission('users:manage')
  revokeSessions(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.users.revokeSessions(scope, access, id);
  }

  @Post(':id/reset-mfa')
  @HttpCode(204)
  @RequirePermission('users:manage')
  async resetMfa(@Scope() scope: DataScope, @Access() access: AccessContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.users.resetMfa(scope, access, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('users:delete')
  async remove(
    @Scope() scope: DataScope,
    @Access() access: AccessContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.users.remove(scope, access, id);
  }
}
