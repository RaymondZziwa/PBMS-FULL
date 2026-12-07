import { randomInt } from 'crypto';
import { businessFee, momoFeePercent } from 'src/payments/marz/fees';

export const CLUB_TITLES = ['Hon', 'Dr', 'Prof', 'Mr', 'Mrs', 'Ms'] as const;
export const CLUB_ID_TYPES = ['NATIONAL_ID', 'PASSPORT', 'OTHER'] as const;

/** Member numbers start here (the first member is 111). */
export const FIRST_MEMBER_NUMBER = 111;
export const MAX_NEXT_OF_KIN = 4;
export const MAX_ATTACHMENTS = 6;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Registration fee. Override in .env if it changes:
 *   CLUB_REGISTRATION_FEE=50000   what the member pays for the initial Monk Package
 * Mobile money charges (default 4%) are paid by the club, not the member: see
 * src/payments/marz/fees.ts (MOMO_FEE_PERCENT, MARZ_FEE_PERCENT).
 */
export const clubFees = () => ({
  registration: Number(process.env.CLUB_REGISTRATION_FEE ?? 50000),
  feePercent: momoFeePercent(),
});

/**
 * A mobile money payment of `price`: the member pays exactly `price` (total);
 * the club wallet receives `base` = price less the charge (MarzPay + service).
 */
export const chargeFor = (price: number) => {
  const f = businessFee(price);
  return { price: f.paid, total: f.paid, marzFee: f.marz, serviceFee: f.service, fee: f.total, base: f.net };
};

/** Loyalty card number, e.g. PBMC-26-048213. Uniqueness is enforced by the database. */
export const newCardNumber = (date = new Date()) =>
  `PBMC-${String(date.getFullYear()).slice(-2)}-${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;

/** Temporary password: 10 characters without look-alikes (0/O, 1/l/I). */
export const tempPassword = () => {
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const upper = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const digits = '23456789';
  const all = lower + upper + digits;
  const pick = (s: string) => s[randomInt(0, s.length)];
  const chars = [pick(lower), pick(upper), pick(digits), ...Array.from({ length: 7 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
};

/**
 * Phone numbers are stored in international form. Ugandan numbers may be typed
 * as 0772…, 772…, 256772… or +256772…; others must start with + and the country code.
 * Returns null if the number isn't valid.
 */
export const normalisePhone = (input: unknown): string | null => {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (raw.startsWith('+') && !digits.startsWith('256')) {
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  let local = digits;
  if (local.startsWith('256')) local = local.slice(3);
  if (local.startsWith('0')) local = local.slice(1);
  return /^[37]\d{8}$/.test(local) ? `+256${local}` : null;
};

export const isEmail = (v: unknown): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export const cleanText = (v: unknown, max = 255): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

export type TrackerStatus = 'DEFAULT' | 'ACTIVE' | 'DEFECTIVE';

/**
 * A month's status from how many of its lots have a quantity:
 * - nothing recorded and the month isn't over yet → DEFAULT
 * - at least half the lots recorded → ACTIVE
 * - fewer than half recorded (including none, once the month is over) → DEFECTIVE
 */
export const monthStatus = (filledLots: number, lots: number, year: number, month: number, today = new Date()): TrackerStatus => {
  const monthOver = year < today.getFullYear() || (year === today.getFullYear() && month < today.getMonth() + 1);
  if (filledLots === 0 && !monthOver) return 'DEFAULT';
  if (lots > 0 && filledLots >= Math.ceil(lots / 2)) return 'ACTIVE';
  return 'DEFECTIVE';
};

export const fullName = (m: { title?: string | null; firstName: string; surname: string; otherName?: string | null }, withTitle = false) =>
  [withTitle ? m.title : null, m.firstName, m.otherName, m.surname].filter(Boolean).join(' ');
