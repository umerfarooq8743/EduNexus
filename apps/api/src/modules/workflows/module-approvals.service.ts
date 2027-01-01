import { ConflictException, Injectable } from '@nestjs/common';
import { APPROVAL_STATUS_LABELS, WORKFLOW_MODULE_HAS_AMOUNT, applicableSteps, type ApprovalStatus, type WorkflowModule, type WorkflowStep } from '@school/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';

type Tx = Prisma.TransactionClient;

/** Work to run once the decision's transaction has committed (notifications). */
export type AfterCommit = (() => void) | void;

export interface ModuleDecision {
  recordId: string;
  /** The person deciding the workflow's last step (or cancelling the request). */
  userId: string;
  note: string | null;
  request: { id: string; number: string };
}

/**
 * What a module does when the workflow engine finishes one of its records. Each runs inside the transaction that
 * records the workflow decision, after the record's row has been locked, so both commit together or not at all.
 * Throwing (for example because the module's own rules no longer allow the approval) leaves the request pending.
 */
export interface ModuleApprovalHandler {
  /** Noun used in messages, e.g. "purchase order". */
  noun: string;
  /** Approve the record exactly like the module's own approval: same checks, side effects and audit entry. */
  approve(tx: Tx, d: ModuleDecision): Promise<AfterCommit>;
  /** Reject the record with the workflow's reason. */
  reject(tx: Tx, d: ModuleDecision & { note: string }): Promise<AfterCommit>;
  /** The requester cancelled the approval request: withdraw the record. Absent when the module has no withdrawal. */
  cancel?(tx: Tx, d: ModuleDecision): Promise<AfterCommit>;
  /** People who may not decide a record although they are not its requester (e.g. the employee the leave is for). */
  excluded?(db: Tx, recordIds: string[]): Promise<Map<string, string[]>>;
}

/** The workflow request behind a module record, as shown on the record's page. */
export interface WorkflowLink {
  requestId: string;
  number: string;
  workflow: string;
  status: ApprovalStatus;
  statusLabel: string;
  waitingFor: { step: string; role: string } | null;
}

export interface StartInput {
  module: WorkflowModule;
  organizationId: string;
  campusId: string;
  recordId: string;
  requestedById: string;
  title: string;
  details?: string | null;
  amount?: number | null;
}

/** Tables holding each module's records, for row locks. Fixed identifiers, never user input. */
const TABLES: Record<WorkflowModule, string> = {
  PURCHASE_ORDER: 'purchase_orders',
  EXPENSE: 'expenses',
  FEE_CONCESSION: 'student_concessions',
  LEAVE_REQUEST: 'leave_requests',
  FEE_REFUND: 'fee_refunds',
  ATTENDANCE_CORRECTION: 'attendance_corrections',
  MARK_SHEET: 'mark_sheets',
};

/**
 * Connects module approvals (purchase orders, expenses, fee concessions, leave, fee refunds, attendance corrections
 * and mark sheets) to the workflow engine.
 * Modules call `start` when a record is submitted and register a handler that the engine calls when the
 * workflow's last step approves, a step rejects, or the requester cancels. Without an active workflow for
 * the module nothing changes: `start` returns null and the module approves as before.
 *
 * Lock order is always the module record first, then the approval request, on every path, so a module-side
 * cancellation and a workflow decision on the same record can't deadlock.
 */
@Injectable()
export class ModuleApprovalsService {
  private readonly handlers = new Map<WorkflowModule, ModuleApprovalHandler>();

  constructor(
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
  ) {}

  register(module: WorkflowModule, handler: ModuleApprovalHandler): void {
    this.handlers.set(module, handler);
  }

  handler(module: WorkflowModule): ModuleApprovalHandler {
    const h = this.handlers.get(module);
    if (!h) throw new Error(`No approval handler registered for ${module}`);
    return h;
  }

  /**
   * Opens the workflow request for a new module record when the organization has an active workflow for that
   * module and at least one of its steps applies to the record's amount. Call inside the transaction that creates
   * the record; pass the returned id to `announce` after it commits. Returns null when the module decides as usual.
   */
  async start(tx: Tx, s: StartInput): Promise<string | null> {
    const d = await tx.workflowDefinition.findFirst({
      where: { organizationId: s.organizationId, appliesTo: s.module, isActive: true },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const version = d?.versions[0];
    if (!d || !version) return null;
    const amount = WORKFLOW_MODULE_HAS_AMOUNT[s.module] ? (s.amount ?? null) : null;
    const steps = applicableSteps(version.steps as unknown as WorkflowStep[], d.usesAmount ? amount : null);
    if (!steps.length) return null; // no step applies at this amount: the module's own approval decides
    const number = await nextSequenceNumber(tx, s.organizationId, 'AR', new Date().getUTCFullYear());
    const r = await tx.approvalRequest.create({
      data: {
        organizationId: s.organizationId,
        campusId: s.campusId,
        number,
        definitionId: d.id,
        versionId: version.id,
        title: s.title.slice(0, 160),
        details: s.details ? s.details.slice(0, 4000) : null,
        amount,
        steps: steps as unknown as Prisma.InputJsonValue,
        requestedById: s.requestedById,
        moduleKey: s.module,
        recordId: s.recordId,
        actions: { create: { action: 'SUBMITTED', actorId: s.requestedById, note: null } },
      },
      select: { id: true },
    });
    await this.audit.record(
      { action: 'SUBMIT', module: 'approvals', entityType: 'ApprovalRequest', entityId: r.id, campusId: s.campusId, summary: `Submitted ${number}: ${d.name} — ${s.title}` },
      tx,
    );
    return r.id;
  }

  /** After the record's transaction commits: tell the first step's approvers. */
  announce(requestId: string | null): void {
    if (requestId) this.events.fire('Approval', () => this.events.approvalRequested(requestId));
  }

  /**
   * The workflow request behind each record (any status), keyed by record id. A record can be submitted again after a
   * rejection (a mark sheet returned for changes), so the latest request is the one shown.
   */
  async links(db: Tx, module: WorkflowModule, recordIds: readonly string[]): Promise<Map<string, WorkflowLink>> {
    const out = new Map<string, WorkflowLink>();
    if (!recordIds.length) return out;
    const rows = await db.approvalRequest.findMany({
      where: { moduleKey: module, recordId: { in: [...new Set(recordIds)] } },
      select: { id: true, number: true, status: true, steps: true, currentStep: true, recordId: true, definition: { select: { name: true } } },
      orderBy: [{ submittedAt: 'desc' }, { number: 'desc' }],
    });
    if (!rows.length) return out;
    const current = (r: (typeof rows)[number]) => (r.status === 'PENDING' ? (r.steps as unknown as WorkflowStep[])[r.currentStep] : undefined);
    const roleIds = [...new Set(rows.map((r) => current(r)?.roleId).filter((id): id is string => !!id))];
    const roles = new Map((roleIds.length ? await db.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } }) : []).map((r) => [r.id, r.name]));
    for (const r of rows) {
      if (out.has(r.recordId!)) continue; // an older request for the same record
      const step = current(r);
      out.set(r.recordId!, {
        requestId: r.id,
        number: r.number,
        workflow: r.definition.name,
        status: r.status,
        statusLabel: APPROVAL_STATUS_LABELS[r.status],
        waitingFor: step ? { step: step.name, role: roles.get(step.roleId) ?? 'Removed role' } : null,
      });
    }
    return out;
  }

  async link(db: Tx, module: WorkflowModule, recordId: string): Promise<WorkflowLink | null> {
    return (await this.links(db, module, [recordId])).get(recordId) ?? null;
  }

  /** The module's own approve/reject endpoints refuse while a workflow is deciding the record. */
  async assertNotRouted(db: Tx, module: WorkflowModule, recordId: string): Promise<void> {
    const link = await this.link(db, module, recordId);
    if (link?.status !== 'PENDING') return;
    const waiting = link.waitingFor ? ` Waiting for: ${link.waitingFor.step} (${link.waitingFor.role}).` : '';
    throw new ConflictException(`This is approved through the workflow “${link.workflow}” (${link.number}).${waiting}`);
  }

  /** Locks the record's row. Always taken before the approval request's row (see the class comment). */
  async lock(tx: Tx, module: WorkflowModule, recordId: string): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM ${Prisma.raw(`"${TABLES[module]}"`)} WHERE "id" = ${recordId}::uuid FOR UPDATE`;
  }

  /**
   * The record was withdrawn or cancelled in its own module: cancel its pending workflow request in the same
   * transaction, after the record's own update (which holds the record's row lock).
   */
  async cancelForRecord(tx: Tx, module: WorkflowModule, recordId: string, userId: string, note: string | null): Promise<void> {
    const r = await tx.approvalRequest.findFirst({ where: { moduleKey: module, recordId, status: 'PENDING' }, select: { id: true, number: true, campusId: true } });
    if (!r) return;
    const { count } = await tx.approvalRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } });
    if (!count) throw new ConflictException('Its approval request was decided just now. Reload to see where it stands.');
    await tx.approvalAction.create({ data: { requestId: r.id, action: 'CANCELLED', actorId: userId, note: note ? note.slice(0, 1000) : null } });
    await this.audit.record(
      { action: 'CANCEL', module: 'approvals', entityType: 'ApprovalRequest', entityId: r.id, campusId: r.campusId, summary: `Cancelled ${r.number}: its ${this.handler(module).noun} was withdrawn` },
      tx,
    );
  }

  /** Ids of the given requests that this user may not decide because of the module's own rules. */
  async excluded(db: Tx, requests: readonly { id: string; moduleKey: WorkflowModule | null; recordId: string | null }[], userId: string): Promise<Set<string>> {
    const out = new Set<string>();
    const byModule = new Map<WorkflowModule, { id: string; recordId: string }[]>();
    for (const r of requests) {
      if (!r.moduleKey || !r.recordId || !this.handlers.get(r.moduleKey)?.excluded) continue;
      byModule.set(r.moduleKey, [...(byModule.get(r.moduleKey) ?? []), { id: r.id, recordId: r.recordId }]);
    }
    for (const [module, rows] of byModule) {
      const people = await this.handler(module).excluded!(db, rows.map((r) => r.recordId));
      for (const r of rows) if (people.get(r.recordId)?.includes(userId)) out.add(r.id);
    }
    return out;
  }
}
