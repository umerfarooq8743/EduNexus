import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { APPROVAL_STATUS_LABELS, WORKFLOW_MODULE_HAS_AMOUNT, WORKFLOW_MODULE_LABELS, applicableSteps, type WorkflowModule, type WorkflowStep } from '@school/shared';
import type {
  ApprovalListQuery,
  CreateWorkflowInput,
  SubmitApprovalInput,
  UpdateWorkflowInput,
  WorkflowListQuery,
} from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { ModuleApprovalsService, type AfterCommit } from './module-approvals.service.js';

const personName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;
const REQUEST_INCLUDE = {
  campus: { select: { id: true, name: true, code: true } },
  definition: { select: { id: true, name: true, usesAmount: true } },
  version: { select: { version: true } },
  requestedBy: PERSON,
} satisfies Prisma.ApprovalRequestInclude;
type RequestRow = Prisma.ApprovalRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

/**
 * Approval workflow engine. A workflow definition is a request type with an ordered chain of role-based
 * steps (optionally only above an amount). Each request pins the version it was submitted under; every
 * step is approved by someone holding that step's role at the request's campus, never by the requester.
 */
@Injectable()
export class WorkflowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
    private readonly modules: ModuleApprovalsService,
  ) {}

  private org(access: AccessContext): string {
    if (!access.organizationId) throw new ForbiddenException('Workflows belong to an organization.');
    return access.organizationId;
  }

  private async roleNames(organizationId: string): Promise<Map<string, string>> {
    const roles = await this.prisma.role.findMany({ where: { organizationId }, select: { id: true, name: true } });
    return new Map(roles.map((r) => [r.id, r.name]));
  }

  private async assertRoles(organizationId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const found = await this.prisma.role.count({ where: { organizationId, id: { in: unique } } });
    if (found !== unique.length) throw new BadRequestException('One of the selected roles no longer exists.');
  }

  private static normaliseSteps(steps: CreateWorkflowInput['steps']): WorkflowStep[] {
    return steps.map((s) => ({ name: s.name, roleId: s.roleId, minAmount: s.minAmount ?? null }));
  }

  /**
   * A workflow attached to a module runs for every record of that module: who may submit comes from the module's own
   * permissions, and amounts only exist where the module's records have one. One active workflow per module.
   */
  private async assertAppliesTo(organizationId: string, id: string | null, d: { appliesTo: WorkflowModule | null; usesAmount: boolean; isActive: boolean; requesterRoleIds: string[] }) {
    if (!d.appliesTo) return;
    const label = WORKFLOW_MODULE_LABELS[d.appliesTo];
    if (d.usesAmount && !WORKFLOW_MODULE_HAS_AMOUNT[d.appliesTo]) throw new BadRequestException(`${label} have no amount, so this workflow can’t use amounts.`);
    if (d.requesterRoleIds.length) throw new BadRequestException(`Who can submit ${label.toLowerCase()} comes from their own permissions. Leave “Who can submit” empty.`);
    if (!d.isActive) return;
    const other = await this.prisma.workflowDefinition.findFirst({ where: { organizationId, appliesTo: d.appliesTo, isActive: true, ...(id ? { id: { not: id } } : {}) }, select: { name: true } });
    if (other) throw new ConflictException(`“${other.name}” already runs for ${label.toLowerCase()}. Turn it off first.`);
  }

  /** Two saves at once both passed the check above; the one-active-workflow-per-module index refused the second. */
  private static oneActive(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new ConflictException('Another workflow already runs for this module, or has this name. Reload and try again.');
    }
    throw e;
  }

  // ─── Definitions ────────────────────────────────────────────────────────────

  async options(access: AccessContext) {
    const organizationId = this.org(access);
    const roles = await this.prisma.role.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    return { roles };
  }

  async listDefinitions(access: AccessContext, q: WorkflowListQuery) {
    const organizationId = this.org(access);
    const where: Prisma.WorkflowDefinitionWhereInput = {
      organizationId,
      ...(q.isActive === undefined ? {} : { isActive: q.isActive }),
      ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total, names] = await Promise.all([
      this.prisma.workflowDefinition.findMany({
        where,
        include: { versions: { orderBy: { version: 'desc' }, take: 1 }, _count: { select: { requests: true } } },
        orderBy: orderByFor(q, ['name', 'createdAt'], [{ name: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.workflowDefinition.count({ where }),
      this.roleNames(organizationId),
    ]);
    return paginated(
      rows.map((d) => ({
        id: d.id,
        name: d.name,
        description: d.description,
        usesAmount: d.usesAmount,
        isActive: d.isActive,
        appliesTo: d.appliesTo,
        appliesToLabel: d.appliesTo ? WORKFLOW_MODULE_LABELS[d.appliesTo] : null,
        version: d.currentVersion,
        requesterRoles: d.requesterRoleIds.map((id) => ({ id, name: names.get(id) ?? 'Removed role' })),
        steps: ((d.versions[0]?.steps ?? []) as unknown as WorkflowStep[]).map((s) => ({ ...s, roleName: names.get(s.roleId) ?? 'Removed role' })),
        requests: d._count.requests,
        updatedAt: d.updatedAt,
      })),
      total,
      q,
    );
  }

  async getDefinition(access: AccessContext, id: string) {
    const organizationId = this.org(access);
    const d = await this.prisma.workflowDefinition.findFirst({
      where: { id, organizationId },
      include: { versions: { orderBy: { version: 'desc' }, include: { createdBy: PERSON } }, createdBy: PERSON },
    });
    if (!d) throw new NotFoundException('Workflow not found.');
    const names = await this.roleNames(organizationId);
    const withNames = (steps: unknown) => (steps as WorkflowStep[]).map((s) => ({ ...s, roleName: names.get(s.roleId) ?? 'Removed role' }));
    return {
      id: d.id,
      name: d.name,
      description: d.description,
      usesAmount: d.usesAmount,
      isActive: d.isActive,
      appliesTo: d.appliesTo,
      appliesToLabel: d.appliesTo ? WORKFLOW_MODULE_LABELS[d.appliesTo] : null,
      version: d.currentVersion,
      requesterRoleIds: d.requesterRoleIds,
      requesterRoles: d.requesterRoleIds.map((rid) => ({ id: rid, name: names.get(rid) ?? 'Removed role' })),
      steps: withNames(d.versions[0]?.steps ?? []),
      createdBy: personName(d.createdBy),
      versions: d.versions.map((v) => ({ version: v.version, steps: withNames(v.steps), createdBy: personName(v.createdBy), createdAt: v.createdAt })),
    };
  }

  async createDefinition(access: AccessContext, user: AuthenticatedUser, input: CreateWorkflowInput) {
    const organizationId = this.org(access);
    await this.assertRoles(organizationId, [...input.requesterRoleIds, ...input.steps.map((s) => s.roleId)]);
    if (!input.usesAmount && input.steps.some((s) => s.minAmount != null)) {
      throw new BadRequestException('Amount conditions need a workflow whose requests carry an amount.');
    }
    if (await this.prisma.workflowDefinition.findFirst({ where: { organizationId, name: { equals: input.name, mode: 'insensitive' } } })) {
      throw new ConflictException(`A workflow called “${input.name}” already exists.`);
    }
    await this.assertAppliesTo(organizationId, null, { appliesTo: input.appliesTo ?? null, usesAmount: input.usesAmount, isActive: true, requesterRoleIds: input.requesterRoleIds });
    const steps = WorkflowsService.normaliseSteps(input.steps);
    return this.prisma.$transaction(async (tx) => {
      const d = await tx.workflowDefinition.create({
        data: {
          organizationId,
          name: input.name,
          description: input.description ?? null,
          requesterRoleIds: [...new Set(input.requesterRoleIds)],
          usesAmount: input.usesAmount,
          appliesTo: input.appliesTo ?? null,
          createdById: user.id,
          versions: { create: { version: 1, steps: steps as unknown as Prisma.InputJsonValue, createdById: user.id } },
        },
      });
      await this.audit.record(
        { action: 'CREATE', module: 'workflows', entityType: 'WorkflowDefinition', entityId: d.id, summary: `Created workflow “${d.name}” with ${steps.length} step(s)`, after: { name: d.name, appliesTo: d.appliesTo, steps } },
        tx,
      );
      return { id: d.id, version: 1 };
    }).catch((e: unknown) => WorkflowsService.oneActive(e));
  }

  async updateDefinition(access: AccessContext, user: AuthenticatedUser, id: string, input: UpdateWorkflowInput) {
    const organizationId = this.org(access);
    const d = await this.prisma.workflowDefinition.findFirst({ where: { id, organizationId }, include: { versions: { orderBy: { version: 'desc' }, take: 1 } } });
    if (!d) throw new NotFoundException('Workflow not found.');
    await this.assertRoles(organizationId, [...(input.requesterRoleIds ?? []), ...(input.steps ?? []).map((s) => s.roleId)]);
    const current = (d.versions[0]?.steps ?? []) as unknown as WorkflowStep[];
    const next = input.steps ? WorkflowsService.normaliseSteps(input.steps) : null;
    const usesAmount = input.usesAmount ?? d.usesAmount;
    if (!usesAmount && (next ?? current).some((s) => s.minAmount != null)) {
      throw new BadRequestException('Amount conditions need a workflow whose requests carry an amount.');
    }
    if (input.name && input.name.toLowerCase() !== d.name.toLowerCase()) {
      if (await this.prisma.workflowDefinition.findFirst({ where: { organizationId, name: { equals: input.name, mode: 'insensitive' }, id: { not: id } } })) {
        throw new ConflictException(`A workflow called “${input.name}” already exists.`);
      }
    }
    const appliesTo = input.appliesTo !== undefined ? input.appliesTo : d.appliesTo;
    await this.assertAppliesTo(organizationId, id, { appliesTo, usesAmount, isActive: input.isActive ?? d.isActive, requesterRoleIds: input.requesterRoleIds ?? d.requesterRoleIds });
    const chainChanged = next !== null && JSON.stringify(next) !== JSON.stringify(current);
    return this.prisma.$transaction(async (tx) => {
      const version = chainChanged ? d.currentVersion + 1 : d.currentVersion;
      if (chainChanged) {
        await tx.workflowVersion.create({ data: { definitionId: id, version, steps: next as unknown as Prisma.InputJsonValue, createdById: user.id } });
      }
      const updated = await tx.workflowDefinition.updateMany({
        where: { id, currentVersion: d.currentVersion },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description ?? null } : {}),
          ...(input.requesterRoleIds !== undefined ? { requesterRoleIds: [...new Set(input.requesterRoleIds)] } : {}),
          ...(input.usesAmount !== undefined ? { usesAmount: input.usesAmount } : {}),
          ...(input.appliesTo !== undefined ? { appliesTo: input.appliesTo } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          currentVersion: version,
        },
      });
      if (updated.count !== 1) throw new ConflictException('Someone else changed this workflow. Reload and try again.');
      const summary = chainChanged
        ? `Published version ${version} of workflow “${input.name ?? d.name}”`
        : input.isActive === false
          ? `Deactivated workflow “${d.name}”`
          : input.isActive === true && !d.isActive
            ? `Reactivated workflow “${d.name}”`
            : `Updated workflow “${input.name ?? d.name}”`;
      await this.audit.record(
        {
          action: input.isActive === false ? 'DEACTIVATE' : input.isActive === true && !d.isActive ? 'ACTIVATE' : 'UPDATE',
          module: 'workflows',
          entityType: 'WorkflowDefinition',
          entityId: id,
          summary,
          before: { name: d.name, isActive: d.isActive, appliesTo: d.appliesTo, version: d.currentVersion, steps: current },
          after: { name: input.name ?? d.name, isActive: input.isActive ?? d.isActive, appliesTo, version, steps: next ?? current },
        },
        tx,
      );
      return { id, version };
    }).catch((e: unknown) => WorkflowsService.oneActive(e));
  }

  // ─── Requests ───────────────────────────────────────────────────────────────

  /** Campuses where the user may submit this request type. */
  private requesterCampuses(access: AccessContext, d: { requesterRoleIds: string[] }): string[] {
    return access.accessibleCampusIds().filter((c) => {
      const roles = access.roleIdsAt(c);
      return roles.length > 0 && (d.requesterRoleIds.length === 0 || roles.some((r) => d.requesterRoleIds.includes(r)));
    });
  }

  /** Active request types the signed-in user can submit, with the campuses they can submit them for. */
  async types(access: AccessContext) {
    const organizationId = this.org(access);
    const defs = await this.prisma.workflowDefinition.findMany({
      where: { organizationId, isActive: true, appliesTo: null },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      orderBy: { name: 'asc' },
    });
    const names = await this.roleNames(organizationId);
    return defs
      .map((d) => ({
        id: d.id,
        name: d.name,
        description: d.description,
        usesAmount: d.usesAmount,
        campusIds: this.requesterCampuses(access, d),
        steps: ((d.versions[0]?.steps ?? []) as unknown as WorkflowStep[]).map((s) => ({ name: s.name, roleName: names.get(s.roleId) ?? 'Removed role', minAmount: s.minAmount ?? null })),
      }))
      .filter((d) => d.campusIds.length > 0);
  }

  async submit(access: AccessContext, user: AuthenticatedUser, input: SubmitApprovalInput) {
    const organizationId = this.org(access);
    const d = await this.prisma.workflowDefinition.findFirst({
      where: { id: input.definitionId, organizationId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!d || !d.isActive) throw new NotFoundException('This request type is not available.');
    if (d.appliesTo) throw new BadRequestException(`“${d.name}” runs for ${WORKFLOW_MODULE_LABELS[d.appliesTo].toLowerCase()}: those requests start in their own module.`);
    if (!this.requesterCampuses(access, d).includes(input.campusId)) {
      throw new ForbiddenException('You can’t submit this type of request for that campus.');
    }
    const amount = d.usesAmount ? (input.amount ?? null) : null;
    if (d.usesAmount && amount === null) throw new BadRequestException('Enter the amount for this request.');
    const version = d.versions[0]!;
    const steps = applicableSteps(version.steps as unknown as WorkflowStep[], amount);
    if (!steps.length) throw new BadRequestException('No approval step applies to this request; ask an administrator to check the workflow.');
    const year = new Date().getUTCFullYear();
    const done = await this.prisma.$transaction(async (tx) => {
      const number = await nextSequenceNumber(tx, organizationId, 'AR', year);
      const r = await tx.approvalRequest.create({
        data: {
          organizationId,
          campusId: input.campusId,
          number,
          definitionId: d.id,
          versionId: version.id,
          title: input.title,
          details: input.details ?? null,
          amount,
          steps: steps as unknown as Prisma.InputJsonValue,
          requestedById: user.id,
          actions: { create: { action: 'SUBMITTED', actorId: user.id, note: null } },
        },
      });
      await this.audit.record(
        { action: 'SUBMIT', module: 'approvals', entityType: 'ApprovalRequest', entityId: r.id, campusId: r.campusId, summary: `Submitted ${number}: ${d.name} — ${input.title}` },
        tx,
      );
      return { id: r.id, number, steps: steps.length };
    });
    this.events.fire('Approval', () => this.events.approvalRequested(done.id));
    return done;
  }

  private present(r: RequestRow, names: Map<string, string>) {
    const steps = r.steps as unknown as WorkflowStep[];
    const current = r.status === 'PENDING' ? steps[r.currentStep] : undefined;
    return {
      id: r.id,
      number: r.number,
      title: r.title,
      type: r.definition.name,
      amount: r.amount === null ? null : r.amount.toNumber(),
      status: r.status,
      statusLabel: APPROVAL_STATUS_LABELS[r.status],
      campus: r.campus,
      requestedBy: { id: r.requestedBy.id, name: personName(r.requestedBy) },
      submittedAt: r.submittedAt,
      decidedAt: r.decidedAt,
      step: r.status === 'PENDING' ? r.currentStep + 1 : null,
      stepCount: steps.length,
      waitingFor: current ? { step: current.name, role: names.get(current.roleId) ?? 'Removed role' } : null,
      /** The module whose record this request approves (purchase order, expense, …), if any. */
      source: r.moduleKey ? { module: r.moduleKey, label: WORKFLOW_MODULE_LABELS[r.moduleKey] } : null,
    };
  }

  /** Is the user the approver of the request's current step? */
  private canDecide(access: AccessContext, user: AuthenticatedUser, r: { status: string; campusId: string; requestedById: string; currentStep: number; steps: unknown }, permission: 'approvals:approve' | 'approvals:reject') {
    if (r.status !== 'PENDING' || r.requestedById === user.id) return false;
    const step = (r.steps as WorkflowStep[])[r.currentStep];
    return !!step && access.hasAtCampus(permission, r.campusId) && access.holdsRoleAt(step.roleId, r.campusId);
  }

  async list(access: AccessContext, user: AuthenticatedUser, q: ApprovalListQuery) {
    const organizationId = this.org(access);
    const names = await this.roleNames(organizationId);
    const search: Prisma.ApprovalRequestWhereInput = q.search
      ? { OR: [{ title: { contains: q.search, mode: 'insensitive' } }, { number: { contains: q.search, mode: 'insensitive' } }] }
      : {};
    if (q.box === 'inbox') {
      const campuses = access.accessibleCampusIds().filter((c) => access.hasAtCampus('approvals:approve', c) || access.hasAtCampus('approvals:reject', c));
      if (!campuses.length) return paginated([], 0, q);
      const rows = await this.prisma.approvalRequest.findMany({
        where: { organizationId, status: 'PENDING', campusId: { in: q.campusId ? campuses.filter((c) => c === q.campusId) : campuses }, requestedById: { not: user.id }, ...search },
        include: REQUEST_INCLUDE,
        orderBy: { submittedAt: 'asc' },
        take: 500,
      });
      const deciding = rows.filter((r) => this.canDecide(access, user, r, 'approvals:approve') || this.canDecide(access, user, r, 'approvals:reject'));
      const excluded = await this.modules.excluded(this.prisma, deciding, user.id);
      const mine = deciding.filter((r) => !excluded.has(r.id));
      const { skip, take } = pageArgs(q);
      return paginated(mine.slice(skip, skip + take).map((r) => this.present(r, names)), mine.length, q);
    }
    let where: Prisma.ApprovalRequestWhereInput;
    if (q.box === 'mine') {
      where = { organizationId, requestedById: user.id };
    } else {
      const campuses = access.campusesWith('approvals:view');
      if (!campuses.length) throw new ForbiddenException('You do not have permission to see all requests.');
      where = { organizationId, campusId: { in: q.campusId ? campuses.filter((c) => c === q.campusId) : campuses } };
    }
    where = { ...where, ...(q.status ? { status: q.status } : {}), ...search };
    const [rows, total] = await Promise.all([
      this.prisma.approvalRequest.findMany({ where, include: REQUEST_INCLUDE, orderBy: orderByFor(q, ['submittedAt', 'number', 'title'], [{ submittedAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.approvalRequest.count({ where }),
    ]);
    return paginated(rows.map((r) => this.present(r, names)), total, q);
  }

  private async loadVisible(access: AccessContext, user: AuthenticatedUser, id: string) {
    const organizationId = this.org(access);
    const r = await this.prisma.approvalRequest.findFirst({ where: { id, organizationId }, include: REQUEST_INCLUDE });
    const visible =
      r &&
      (r.requestedById === user.id ||
        access.hasAtCampus('approvals:view', r.campusId) ||
        this.canDecide(access, user, r, 'approvals:approve') ||
        this.canDecide(access, user, r, 'approvals:reject'));
    if (!r || !visible) throw new NotFoundException('Request not found.');
    return r;
  }

  async get(access: AccessContext, user: AuthenticatedUser, id: string) {
    const r = await this.loadVisible(access, user, id);
    const names = await this.roleNames(r.organizationId);
    const actions = await this.prisma.approvalAction.findMany({ where: { requestId: id }, include: { actor: PERSON }, orderBy: { createdAt: 'asc' } });
    const steps = r.steps as unknown as WorkflowStep[];
    const excluded = (await this.modules.excluded(this.prisma, [r], user.id)).has(r.id);
    return {
      ...this.present(r, names),
      details: r.details,
      version: r.version.version,
      steps: steps.map((s, i) => ({
        name: s.name,
        role: names.get(s.roleId) ?? 'Removed role',
        minAmount: s.minAmount ?? null,
        state: i < r.currentStep ? 'APPROVED' : i === r.currentStep && r.status === 'PENDING' ? 'CURRENT' : i === r.currentStep && r.status === 'REJECTED' ? 'REJECTED' : 'WAITING',
      })),
      history: actions.map((a) => ({ id: a.id, action: a.action, step: a.stepName, actor: personName(a.actor), note: a.note, at: a.createdAt })),
      canApprove: !excluded && this.canDecide(access, user, r, 'approvals:approve'),
      canReject: !excluded && this.canDecide(access, user, r, 'approvals:reject'),
      canCancel: r.status === 'PENDING' && r.requestedById === user.id && (!r.moduleKey || !!this.modules.handler(r.moduleKey).cancel),
    };
  }

  async decide(access: AccessContext, user: AuthenticatedUser, id: string, decision: 'APPROVE' | 'REJECT', note: string | null) {
    const r = await this.loadVisible(access, user, id);
    if (r.status !== 'PENDING') throw new ConflictException(`This request is already ${APPROVAL_STATUS_LABELS[r.status].toLowerCase()}.`);
    if (r.requestedById === user.id) throw new ForbiddenException('You can’t approve or reject your own request.');
    const permission = decision === 'APPROVE' ? 'approvals:approve' : 'approvals:reject';
    if (!this.canDecide(access, user, r, permission)) {
      throw new ForbiddenException('This request is waiting for someone else’s approval.');
    }
    if ((await this.modules.excluded(this.prisma, [r], user.id)).has(r.id)) throw new ForbiddenException('You can’t approve or reject a request about yourself.');
    const steps = r.steps as unknown as WorkflowStep[];
    const step = steps[r.currentStep]!;
    const final = decision === 'REJECT' || r.currentStep + 1 === steps.length;
    const { done, after } = await this.prisma.$transaction(async (tx): Promise<{ done: { id: string; status: string; step: number | null }; after: AfterCommit }> => {
      // A module record is locked first, as on the module's own paths, so the two sides can't deadlock.
      if (r.moduleKey && r.recordId) await this.modules.lock(tx, r.moduleKey, r.recordId);
      const updated = await tx.approvalRequest.updateMany({
        where: { id, status: 'PENDING', currentStep: r.currentStep },
        data:
          decision === 'APPROVE'
            ? { currentStep: r.currentStep + 1, ...(final ? { status: 'APPROVED', decidedAt: new Date() } : {}) }
            : { status: 'REJECTED', decidedAt: new Date() },
      });
      if (updated.count !== 1) throw new ConflictException('Someone else acted on this request first. Reload to see where it stands.');
      await tx.approvalAction.create({ data: { requestId: id, stepIndex: r.currentStep, stepName: step.name, action: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorId: user.id, note } });
      await this.audit.record(
        {
          action: decision,
          module: 'approvals',
          entityType: 'ApprovalRequest',
          entityId: id,
          campusId: r.campusId,
          summary:
            decision === 'REJECT'
              ? `Rejected ${r.number} at “${step.name}”`
              : final
                ? `Approved ${r.number} (final step “${step.name}”)`
                : `Approved ${r.number} at “${step.name}”; moved to “${steps[r.currentStep + 1]!.name}”`,
        },
        tx,
      );
      // The last approval, or any rejection, decides the module record in this transaction with the module's own rules
      // and side effects. If those refuse, everything rolls back and the request stays where it was.
      let after: AfterCommit = undefined;
      if (r.moduleKey && r.recordId && final) {
        const handler = this.modules.handler(r.moduleKey);
        // Module records keep decision notes of up to 500 characters; the full note stays in the request's history.
        const d = { recordId: r.recordId, userId: user.id, note: note ? note.slice(0, 500) : null, request: { id, number: r.number } };
        after = decision === 'APPROVE' ? await handler.approve(tx, d) : await handler.reject(tx, { ...d, note: d.note ?? '' });
      }
      return { done: { id, status: decision === 'REJECT' ? 'REJECTED' : final ? 'APPROVED' : 'PENDING', step: final ? null : r.currentStep + 2 }, after };
    });
    if (done.status === 'PENDING') this.events.fire('Approval', () => this.events.approvalRequested(id));
    after?.();
    return done;
  }

  async cancel(access: AccessContext, user: AuthenticatedUser, id: string, note: string | null) {
    const r = await this.loadVisible(access, user, id);
    if (r.requestedById !== user.id) throw new ForbiddenException('Only the person who submitted a request can cancel it.');
    if (r.status !== 'PENDING') throw new ConflictException(`This request is already ${APPROVAL_STATUS_LABELS[r.status].toLowerCase()}.`);
    const handler = r.moduleKey ? this.modules.handler(r.moduleKey) : null;
    if (handler && !handler.cancel) throw new ConflictException(`A ${handler.noun} can’t be withdrawn once requested. Ask an approver to reject it.`);
    const { done, after } = await this.prisma.$transaction(async (tx) => {
      if (r.moduleKey && r.recordId) await this.modules.lock(tx, r.moduleKey, r.recordId);
      const updated = await tx.approvalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } });
      if (updated.count !== 1) throw new ConflictException('This request was decided while you were cancelling it. Reload to see where it stands.');
      await tx.approvalAction.create({ data: { requestId: id, action: 'CANCELLED', actorId: user.id, note } });
      await this.audit.record({ action: 'CANCEL', module: 'approvals', entityType: 'ApprovalRequest', entityId: id, campusId: r.campusId, summary: `Cancelled ${r.number}` }, tx);
      // Cancelling the request withdraws the module record with it.
      const after: AfterCommit = handler?.cancel && r.recordId ? await handler.cancel(tx, { recordId: r.recordId, userId: user.id, note: note ? note.slice(0, 500) : null, request: { id, number: r.number } }) : undefined;
      return { done: { id, status: 'CANCELLED' }, after };
    });
    after?.();
    return done;
  }
}
