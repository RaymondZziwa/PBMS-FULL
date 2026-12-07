/**
 * Mobile money charges are paid by the business, never the customer.
 * The customer pays exactly the price; the business receives the price less
 * the charge (default 4% of every mobile money payment).
 *
 * .env (optional):
 *   MOMO_FEE_PERCENT=4      total charge taken from each mobile money payment
 *   MARZ_FEE_PERCENT=3      MarzPay's part of it (the rest is the system's service fee)
 */
export const momoFeePercent = () => {
  const v = Number(process.env.MOMO_FEE_PERCENT ?? 4);
  return Number.isFinite(v) && v >= 0 && v < 50 ? v : 4;
};
const marzPercent = () => {
  const v = Number(process.env.MARZ_FEE_PERCENT ?? process.env.CLUB_MARZ_FEE_PERCENT ?? 3);
  return Number.isFinite(v) && v >= 0 ? v : 3;
};

/** What a mobile money payment of `amount` costs the business, and what it keeps. */
export const businessFee = (amount: number) => {
  const paid = Math.max(0, Math.round(amount));
  const total = Math.round((paid * momoFeePercent()) / 100);
  const marz = Math.min(total, Math.ceil((paid * marzPercent()) / 100));
  return { paid, total, marz, service: total - marz, net: paid - total };
};
