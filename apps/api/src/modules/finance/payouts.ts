import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PAYOUT_STATUS_LABELS, type PayoutStatus } from '@school/shared';
import type { PayoutDecisionInput, PayoutPaymentInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { toDateOnly } from '../../common/dates.js';
import type { AccessContext } from '../access/access-context.js';

/**
 * Money going out: expenses and fee refunds share one lifecycle.
 *   PENDING → APPROVED (a payable is posted) → PAID (cash or bank goes down) → REVERSED
 *   PENDING → REJECTED, or CANCELLED by the requester; APPROVED → REVERSED before payment
 * The database guard trigger enforces the same transitions.
 */
export type PayoutModule = 'expenses' | 'fee_refunds';

const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;
export const PAYOUT_SELECT = {
  id: true,
  campusId: true,
  number: true,
  amount: true,
  status: true,
  decidedAt: true,
  decisionNote: true,
  paidOn: true,
  paymentMethod: true,
  paymentReference: true,
  reversedAt: true,
  reversalReason: true,
  createdAt: true,
  campus: { select: { id: true, name: true } },
  requestedBy: PERSON,
  decidedBy: PERSON,
  paidBy: PERSON,
  reversedBy: PERSON,
} as const;

/** What the viewer may do with this record now (the endpoints check the same rules again). */
export function payoutActions(access: AccessContext, userId: string, module: PayoutModule, p: { status: PayoutStatus; campusId: string; requestedBy: { id: string } }) {
  const own = p.requestedBy.id === userId;
  const pending = p.status === 'PENDING';
  return {
    canApprove: pending && !own && access.hasAtCampus(`${module}:approve`, p.campusId),
    canReject: pending && !own && access.hasAtCampus(`${module}:reject`, p.campusId),
    canWithdraw: pending && own && access.hasAtCampus(`${module}:create`, p.campusId),
    canPay: p.status === 'APPROVED' && access.hasAtCampus('finance:create', p.campusId),
    canReverse: (p.status === 'APPROVED' || p.status === 'PAID') && access.hasAtCampus('finance:approve', p.campusId),
  };
}

const NEXT: Record<PayoutStatus, readonly PayoutStatus[]> = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['PAID', 'REVERSED'],
  PAID: ['REVERSED'],
  REJECTED: [],
  CANCELLED: [],
  REVERSED: [],
};
export function assertTransition(noun: string, from: PayoutStatus, to: PayoutStatus): void {
  if (!NEXT[from].includes(to)) throw new ConflictException(`This ${noun} can't be changed any more. Its status is “${PAYOUT_STATUS_LABELS[from]}”.`);
}

/** Separation of duties: nobody decides their own request. */
export function assertCanDecide(access: AccessContext, userId: string, module: PayoutModule, p: { campusId: string; requestedById: string }, decision: PayoutDecisionInput['decision']): void {
  if (!access.hasAtCampus(`${module}:${decision === 'APPROVED' ? 'approve' : 'reject'}`, p.campusId)) throw new ForbiddenException('You do not have permission to make this decision.');
  if (p.requestedById === userId) throw new ForbiddenException('You cannot decide your own request.');
}

export function assertPaymentDate(paidOn: string, earliest: string, today: string, earliestLabel: string): void {
  if (paidOn > today) throw new BadRequestException('The payment date cannot be in the future.');
  if (paidOn < earliest) throw new BadRequestException(`The payment date cannot be before ${earliestLabel}.`);
}

export const decisionData = (userId: string, input: PayoutDecisionInput) => ({ status: input.decision, decidedById: userId, decidedAt: new Date(), decisionNote: input.note ?? null });
export const paymentData = (userId: string, input: PayoutPaymentInput) =>
  ({ status: 'PAID', paidById: userId, paidOn: toDateOnly(input.paidOn), paymentMethod: input.method, paymentReference: input.reference ?? null }) as const;
export const reversalData = (userId: string, reason: string) => ({ status: 'REVERSED', reversedById: userId, reversedAt: new Date(), reversalReason: reason }) as const;

export function assertClaimed(result: Prisma.BatchPayload): void {
  if (!result.count) throw new ConflictException('Someone else changed this just now. Reload and check its status.');
}
