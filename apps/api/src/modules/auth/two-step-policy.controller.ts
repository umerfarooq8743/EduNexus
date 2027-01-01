import { Controller, Get, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { twoStepPolicySchema, type TwoStepPolicyInput } from '@school/validation';
import { ZodBody } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { TwoStepPolicyService } from './two-step-policy.service.js';

@ApiTags('Organization')
@Controller('organization/two-step')
export class TwoStepPolicyController {
  constructor(private readonly policy: TwoStepPolicyService) {}

  /** Roles, whether each requires two-step sign-in, and how many holders haven't turned it on. */
  @Get()
  @RequirePermission('organization:configure', 'organization')
  get(@Scope() scope: DataScope) {
    return this.policy.get(scope.organizationId);
  }

  /** Replaces the roles that require two-step sign-in. */
  @Put()
  @RequirePermission('organization:configure', 'organization')
  set(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(twoStepPolicySchema) body: TwoStepPolicyInput) {
    return this.policy.set(scope.organizationId, user, body.roleIds);
  }
}
