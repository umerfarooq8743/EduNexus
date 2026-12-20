import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { APPROVAL_STATUS_LABELS, applicableSteps, type WorkflowStep } from '@school/shared';
import type {
  ApprovalListQuery,
  CreateWorkflowInput,
  SubmitApprovalInput,
  UpdateWorkflowInput,
  WorkflowListQuery,
} from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';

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
    const steps = WorkflowsService.normaliseSteps(input.steps);
    return this.prisma.$transaction(async (tx) => {
      const d = await tx.workflowDefinition.create({
        data: {
          organizationId,
          name: input.name,
          description: input.description ?? null,
          requesterRoleIds: [...new Set(input.requesterRoleIds)],
          usesAmount: input.usesAmount,
          createdById: user.id,
          versions: { create: { version: 1, steps: steps as unknown as Prisma.InputJsonValue, createdById: user.id } },
        },
      });
      await this.audit.record(
        { action: 'CREATE', module: 'workflows', entityType: 'WorkflowDefinition', entityId: d.id, summary: `Created workflow “${d.name}” with ${steps.length} step(s)`, after: { name: d.name, steps } },
        tx,
      );
      return { id: d.id, version: 1 };
    });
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
          before: { name: d.name, isActive: d.isActive, version: d.currentVersion, steps: current },
          after: { name: input.name ?? d.name, isActive: input.isActive ?? d.isActive, version, steps: next ?? current },
        },
        tx,
      );
      return { id, version };
    });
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
      where: { organizationId, isActive: true },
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
      const mine = rows.filter((r) => this.canDecide(access, user, r, 'approvals:approve') || this.canDecide(access, user, r, 'approvals:reject'));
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
      canApprove: this.canDecide(access, user, r, 'approvals:approve'),
      canReject: this.canDecide(access, user, r, 'approvals:reject'),
      canCancel: r.status === 'PENDING' && r.requestedById === user.id,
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
    const steps = r.steps as unknown as WorkflowStep[];
    const step = steps[r.currentStep]!;
    const final = decision === 'REJECT' || r.currentStep + 1 === steps.length;
    const done = await this.prisma.$transaction(async (tx) => {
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
      return { id, status: decision === 'REJECT' ? 'REJECTED' : final ? 'APPROVED' : 'PENDING', step: final ? null : r.currentStep + 2 };
    });
    if (done.status === 'PENDING') this.events.fire('Approval', () => this.events.approvalRequested(id));
    return done;
  }

  async cancel(access: AccessContext, user: AuthenticatedUser, id: string, note: string | null) {
    const r = await this.loadVisible(access, user, id);
    if (r.requestedById !== user.id) throw new ForbiddenException('Only the person who submitted a request can cancel it.');
    if (r.status !== 'PENDING') throw new ConflictException(`This request is already ${APPROVAL_STATUS_LABELS[r.status].toLowerCase()}.`);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.approvalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } });
      if (updated.count !== 1) throw new ConflictException('This request was decided while you were cancelling it. Reload to see where it stands.');
      await tx.approvalAction.create({ data: { requestId: id, action: 'CANCELLED', actorId: user.id, note } });
      await this.audit.record({ action: 'CANCEL', module: 'approvals', entityType: 'ApprovalRequest', entityId: id, campusId: r.campusId, summary: `Cancelled ${r.number}` }, tx);
      return { id, status: 'CANCELLED' };
    });
  }
}
