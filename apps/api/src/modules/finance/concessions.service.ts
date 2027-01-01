import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CONCESSION_STATUS_LABELS } from '@school/shared';
import type { ConcessionDecisionInput, ConcessionInput, ConcessionListQuery } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { ModuleApprovalsService, type ModuleDecision } from '../workflows/module-approvals.service.js';
import { STUDENT_BRIEF, financeCampuses } from './finance.helpers.js';

const CONCESSION_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  feeHeadId: true,
  type: true,
  value: true,
  reason: true,
  status: true,
  decidedAt: true,
  decisionNote: true,
  createdAt: true,
  student: { select: STUDENT_BRIEF },
  academicYear: { select: { id: true, name: true } },
  feeHead: { select: { id: true, name: true } },
  requestedBy: { select: { id: true, firstName: true, lastName: true } },
  decidedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.StudentConcessionSelect;

/** Allowed decisions from each status. */
const NEXT: Record<string, readonly string[]> = { PENDING: ['APPROVED', 'REJECTED'], APPROVED: ['REVOKED'], REJECTED: [], REVOKED: [] };
const DECIDING = { id: true, status: true, campusId: true, requestedById: true, student: { select: { firstName: true, lastName: true } } } as const satisfies Prisma.StudentConcessionSelect;
type Deciding = Prisma.StudentConcessionGetPayload<{ select: typeof DECIDING }>;

@Injectable()
export class ConcessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ModuleApprovalsService,
  ) {
    // When the organization attaches a workflow to fee concessions, its last step approves the concession here.
    // Concessions have no withdrawal, so their approval requests can't be cancelled either.
    approvals.register('FEE_CONCESSION', {
      noun: 'fee concession',
      approve: async (tx, d) => void (await this.applyDecision(tx, await this.pendingConcession(tx, d), d.userId, 'APPROVED', d.note, ` through ${d.request.number}`)),
      reject: async (tx, d) => void (await this.applyDecision(tx, await this.pendingConcession(tx, d), d.userId, 'REJECTED', d.note, ` through ${d.request.number}`)),
    });
  }

  async list(scope: DataScope, access: AccessContext, userId: string, q: ConcessionListQuery) {
    const where: Prisma.StudentConcessionWhereInput = {
      AND: [
        { organizationId: scope.organizationId, campusId: { in: financeCampuses(scope, q.campusId) } },
        q.studentId ? { studentId: q.studentId } : {},
        q.status ? { status: q.status } : {},
        q.search
          ? {
              OR: [
                { student: { admissionNumber: { contains: q.search, mode: 'insensitive' } } },
                { student: { firstName: { contains: q.search, mode: 'insensitive' } } },
                { student: { lastName: { contains: q.search, mode: 'insensitive' } } },
                { reason: { contains: q.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.studentConcession.findMany({ where, select: CONCESSION_SELECT, orderBy: orderByFor(q, ['createdAt', 'status'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.studentConcession.count({ where }),
    ]);
    const links = await this.approvals.links(this.prisma, 'FEE_CONCESSION', items.map((c) => c.id));
    return paginated(
      present(
        items.map((c) => {
          const workflow = links.get(c.id) ?? null;
          // While a workflow decides the concession, it is approved there, not here.
          const open = c.status === 'PENDING' && workflow?.status !== 'PENDING';
          return {
            ...c,
            workflow,
            // Separation of duties: nobody decides their own request.
            canApprove: c.requestedBy.id !== userId && open && access.hasAtCampus('fee_concessions:approve', c.campusId),
            canReject: c.requestedBy.id !== userId && open && access.hasAtCampus('fee_concessions:reject', c.campusId),
            canRevoke: c.requestedBy.id !== userId && c.status === 'APPROVED' && access.hasAtCampus('fee_concessions:approve', c.campusId),
          };
        }),
      ),
      total,
      q,
    );
  }

  async create(scope: DataScope, userId: string, input: ConcessionInput) {
    const student = await this.prisma.student.findFirst({
      where: { id: input.studentId, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) }, deletedAt: null },
      select: { id: true, campusId: true, firstName: true, lastName: true, admissionNumber: true },
    });
    if (!student) throw new NotFoundException('Student not found.');
    const [year, head] = await Promise.all([
      this.prisma.academicYear.findFirst({ where: { id: input.academicYearId, organizationId: scope.organizationId }, select: { id: true, name: true } }),
      input.feeHeadId ? this.prisma.feeHead.findFirst({ where: { id: input.feeHeadId, organizationId: scope.organizationId, isActive: true }, select: { id: true, name: true } }) : null,
    ]);
    if (!year) throw new BadRequestException('Academic year not found.');
    if (input.feeHeadId && !head) throw new BadRequestException('Fee head not found.');
    const done = await this.prisma.$transaction(async (tx) => {
      const c = await tx.studentConcession.create({
        data: {
          organizationId: scope.organizationId,
          campusId: student.campusId,
          studentId: student.id,
          academicYearId: year.id,
          feeHeadId: head?.id ?? null,
          type: input.type,
          value: input.value,
          reason: input.reason,
          requestedById: userId,
        },
        select: CONCESSION_SELECT,
      });
      const what = input.type === 'PERCENTAGE' ? `${input.value}%` : input.value.toFixed(2);
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'fee_concessions',
          entityType: 'StudentConcession',
          entityId: c.id,
          campusId: student.campusId,
          summary: `Requested a ${what} concession on ${head?.name ?? 'all fees'} for ${student.firstName} ${student.lastName} (${student.admissionNumber}), ${year.name}`,
        },
        tx,
      );
      const requestId = await this.approvals.start(tx, {
        module: 'FEE_CONCESSION',
        organizationId: scope.organizationId,
        campusId: student.campusId,
        recordId: c.id,
        requestedById: userId,
        title: `Fee concession for ${student.firstName} ${student.lastName} (${student.admissionNumber})`,
        details: `${what} on ${head?.name ?? 'all fees'}, ${year.name}.\nReason: ${input.reason}`,
      });
      return { requestId, concession: present(c) };
    });
    this.approvals.announce(done.requestId);
    return done.concession;
  }

  /** Approve, reject or revoke. Approved concessions apply to vouchers generated afterwards. */
  async decide(scope: DataScope, access: AccessContext, userId: string, id: string, input: ConcessionDecisionInput) {
    const c = await this.prisma.studentConcession.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: DECIDING,
    });
    if (!c) throw new NotFoundException('Concession not found.');
    const needed = input.decision === 'REJECTED' ? 'fee_concessions:reject' : 'fee_concessions:approve';
    if (!access.hasAtCampus(needed, c.campusId)) throw new ForbiddenException('You do not have permission to make this decision.');
    if (c.requestedById === userId) throw new ForbiddenException('You cannot decide a concession you requested.');
    if (input.decision !== 'REVOKED') await this.approvals.assertNotRouted(this.prisma, 'FEE_CONCESSION', id);
    if (!NEXT[c.status]!.includes(input.decision)) {
      throw new ConflictException(`A concession that is ${CONCESSION_STATUS_LABELS[c.status].toLowerCase()} cannot be ${CONCESSION_STATUS_LABELS[input.decision].toLowerCase()}.`);
    }
    return this.prisma.$transaction((tx) => this.applyDecision(tx, c, userId, input.decision, input.note ?? null));
  }

  private async applyDecision(tx: Prisma.TransactionClient, c: Deciding, userId: string, decision: ConcessionDecisionInput['decision'], note: string | null, via = '') {
    const id = c.id;
    const done = await tx.studentConcession.updateMany({
      where: { id, status: c.status },
      data: { status: decision, decidedById: userId, decidedAt: new Date(), decisionNote: note },
    });
    if (!done.count) throw new ConflictException('Someone else decided this concession just now.');
    const action = decision === 'APPROVED' ? 'APPROVE' : decision === 'REJECTED' ? 'REJECT' : 'REVOKE';
    await this.audit.record(
      {
        action,
        module: 'fee_concessions',
        entityType: 'StudentConcession',
        entityId: id,
        campusId: c.campusId,
        summary: `${CONCESSION_STATUS_LABELS[decision]} concession for ${c.student.firstName} ${c.student.lastName}${via}${note ? `: ${note}` : ''}`,
      },
      tx,
    );
    return present(await tx.studentConcession.findUniqueOrThrow({ where: { id }, select: CONCESSION_SELECT }));
  }

  /** The concession a workflow is finishing (its row is already locked): still pending, and never decided by its requester. */
  private async pendingConcession(tx: Prisma.TransactionClient, d: ModuleDecision) {
    const c = await tx.studentConcession.findUniqueOrThrow({ where: { id: d.recordId }, select: DECIDING });
    if (c.status !== 'PENDING') throw new ConflictException(`This concession is already ${CONCESSION_STATUS_LABELS[c.status].toLowerCase()}.`);
    if (c.requestedById === d.userId) throw new ForbiddenException('You cannot decide a concession you requested.');
    return c;
  }
}
