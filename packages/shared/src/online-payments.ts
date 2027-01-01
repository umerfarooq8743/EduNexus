// Online fee payments (Phase D): a provider-agnostic payment link per voucher, settled by a signed webhook.

export const PAYMENT_PROVIDERS = ['none', 'stripe'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
export const PAYMENT_PROVIDER_LABELS: Record<PaymentProvider, string> = { none: 'Not set up', stripe: 'Stripe' };

export const PAYMENT_LINK_STATUSES = ['OPEN', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED', 'REFUSED'] as const;
export type PaymentLinkStatus = (typeof PAYMENT_LINK_STATUSES)[number];
export const PAYMENT_LINK_STATUS_LABELS: Record<PaymentLinkStatus, string> = {
  OPEN: 'Waiting for payment',
  PAID: 'Paid',
  EXPIRED: 'Expired',
  CANCELLED: 'Replaced by a newer link',
  FAILED: 'Payment failed',
  // The provider took the money but the school's rules refused it (for example, the voucher was paid at the
  // counter in the meantime). Staff refund it from the provider's dashboard.
  REFUSED: 'Paid online but not recorded',
};

/** Currencies the card networks charge without minor units (Stripe's list). */
export const ZERO_DECIMAL_CURRENCIES: readonly string[] = ['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'];
/** Currencies with three minor digits (Stripe's list). */
export const THREE_DECIMAL_CURRENCIES: readonly string[] = ['BHD', 'JOD', 'KWD', 'OMR', 'TND'];

const minorDigits = (currency: string): number => {
  const c = currency.toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.includes(c)) return 0;
  if (THREE_DECIMAL_CURRENCIES.includes(c)) return 3;
  return 2;
};

/**
 * Amount → the integer a payment provider expects (4500.5 PKR → 450050; 4500 JPY → 4500).
 * Zero-decimal currencies can't carry fractions, so a fractional amount is refused rather than rounded.
 */
export function toMinorUnits(amount: number, currency: string): number {
  const digits = minorDigits(currency);
  const scaled = Math.round(Math.abs(amount) * 10 ** digits + 1e-6) * Math.sign(amount);
  if (digits === 0 && Math.round(amount * 100) % 100 !== 0) throw new RangeError(`${currency.toUpperCase()} amounts can't have decimals.`);
  return scaled;
}

/** The provider's integer amount → money (450050 PKR → 4500.5). */
export function fromMinorUnits(minor: number, currency: string): number {
  const digits = minorDigits(currency);
  return Math.round((minor / 10 ** digits) * 100) / 100;
}
