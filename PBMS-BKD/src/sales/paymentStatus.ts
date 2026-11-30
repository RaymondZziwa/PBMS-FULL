/** Money to 2 decimal places, so tiny float leftovers never count as a balance. */
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * The payment status follows the balance, never the payment method:
 * nothing owed → fully paid; nothing paid → unpaid; otherwise part paid.
 */
export type SalePaymentStatus = 'FULLY_PAID' | 'PARTIALLY_PAID' | 'UNPAID';

export const paymentStatusFor = (total: unknown, balance: unknown): SalePaymentStatus => {
  const t = cents(Number(total) || 0);
  const b = cents(Number(balance) || 0);
  if (b <= 0) return 'FULLY_PAID';
  if (b >= t) return 'UNPAID';
  return 'PARTIALLY_PAID';
};

/** Balance after a payment, never below zero. */
export const balanceAfter = (balance: unknown, paid: unknown) => Math.max(0, cents((Number(balance) || 0) - (Number(paid) || 0)));
