'use client';

import { useQuery } from '@tanstack/react-query';
import { CONCESSION_STATUS_LABELS, FEE_VOUCHER_STATUS_LABELS, PAYMENT_METHOD_LABELS, type ConcessionStatus, type FeeVoucherStatus, type PaymentMethod } from '@school/shared';
import { Badge } from '@school/ui/display';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { FeeOptions } from './types';

/** Money in the organization's currency, e.g. "Rs 4,500.00" / "$4,500.00". */
export function useMoney() {
  const { organization } = useSession();
  const currency = organization?.currency ?? 'USD';
  const locale = organization?.locale ?? 'en';
  let fmt: Intl.NumberFormat;
  try {
    fmt = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    fmt = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
  }
  return (amount: number | null | undefined) => fmt.format(amount ?? 0);
}

export function Money({ value, className }: { value: number | null | undefined; className?: string }) {
  const money = useMoney();
  return <span className={`tabular-nums ${className ?? ''}`}>{money(value)}</span>;
}

const VOUCHER_VARIANT: Record<FeeVoucherStatus, 'warning' | 'info' | 'success' | 'muted'> = { UNPAID: 'warning', PARTIALLY_PAID: 'info', PAID: 'success', CANCELLED: 'muted' };
export function VoucherStatusBadge({ status, overdue }: { status: FeeVoucherStatus; overdue?: boolean }) {
  if (overdue) return <Badge variant="destructive">Overdue</Badge>;
  return <Badge variant={VOUCHER_VARIANT[status]}>{FEE_VOUCHER_STATUS_LABELS[status]}</Badge>;
}

const CONCESSION_VARIANT: Record<ConcessionStatus, 'warning' | 'success' | 'destructive' | 'muted'> = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'destructive', REVOKED: 'muted' };
export function ConcessionStatusBadge({ status }: { status: ConcessionStatus }) {
  return <Badge variant={CONCESSION_VARIANT[status]}>{CONCESSION_STATUS_LABELS[status]}</Badge>;
}

export function MethodLabel({ method }: { method: PaymentMethod }) {
  return <>{PAYMENT_METHOD_LABELS[method]}</>;
}

export function useFeeOptions(enabled = true) {
  const { campusId } = useSession();
  return useQuery({ queryKey: ['fees', 'options', campusId], queryFn: () => api.get<FeeOptions>('/fee-structures/options'), enabled, staleTime: 60_000 });
}

/** `YYYY-MM` for the current local month, offset by `months`. */
export function monthOf(offset = 0) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const studentName = (s: { firstName: string; lastName: string }) => `${s.firstName} ${s.lastName}`;
