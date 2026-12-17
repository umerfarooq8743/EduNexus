import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CONCESSION_STATUS_LABELS } from '@school/shared';
import type { ConcessionDecisionInput, ConcessionInput, ConcessionListQuery } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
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

@Injectable()
export class ConcessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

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
    return paginated(
      present(
        items.map((c) => ({
          ...c,
          // Separation of duties: nobody decides their own request.
          canApprove: c.requestedBy.id !== userId && c.status === 'PENDING' && access.hasAtCampus('fee_concessions:approve', c.campusId),
          canReject: c.requestedBy.id !== userId && c.status === 'PENDING' && access.hasAtCampus('fee_concessions:reject', c.campusId),
          canRevoke: c.requestedBy.id !== userId && c.status === 'APPROVED' && access.hasAtCampus('fee_concessions:approve', c.campusId),
        })),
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
    return this.prisma.$transaction(async (tx) => {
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
      return present(c);
    });
  }

  /** Approve, reject or revoke. Approved concessions apply to vouchers generated afterwards. */
  async decide(scope: DataScope, access: AccessContext, userId: string, id: string, input: ConcessionDecisionInput) {
    const c = await this.prisma.studentConcession.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: financeCampuses(scope) } },
      select: { id: true, status: true, campusId: true, requestedById: true, student: { select: { firstName: true, lastName: true } } },
    });
    if (!c) throw new NotFoundException('Concession not found.');
    const needed = input.decision === 'REJECTED' ? 'fee_concessions:reject' : 'fee_concessions:approve';
    if (!access.hasAtCampus(needed, c.campusId)) throw new ForbiddenException('You do not have permission to make this decision.');
    if (c.requestedById === userId) throw new ForbiddenException('You cannot decide a concession you requested.');
    if (!NEXT[c.status]!.includes(input.decision)) {
      throw new ConflictException(`A concession that is ${CONCESSION_STATUS_LABELS[c.status].toLowerCase()} cannot be ${CONCESSION_STATUS_LABELS[input.decision].toLowerCase()}.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const done = await tx.studentConcession.updateMany({
        where: { id, status: c.status },
        data: { status: input.decision, decidedById: userId, decidedAt: new Date(), decisionNote: input.note ?? null },
      });
      if (!done.count) throw new ConflictException('Someone else decided this concession just now.');
      const action = input.decision === 'APPROVED' ? 'APPROVE' : input.decision === 'REJECTED' ? 'REJECT' : 'REVOKE';
      await this.audit.record(
        {
          action,
          module: 'fee_concessions',
          entityType: 'StudentConcession',
          entityId: id,
          campusId: c.campusId,
          summary: `${CONCESSION_STATUS_LABELS[input.decision]} concession for ${c.student.firstName} ${c.student.lastName}${input.note ? `: ${input.note}` : ''}`,
        },
        tx,
      );
      return present(await tx.studentConcession.findUniqueOrThrow({ where: { id }, select: CONCESSION_SELECT }));
    });
  }
}
