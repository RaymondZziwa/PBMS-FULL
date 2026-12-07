import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Receipt series. Each has its own running number per year:
 *   RCP-2026-000123  shop POS
 *   MSG-2026-000123  massage / services POS
 *   EXR-2026-000123  exhibition POS
 *   MCR-2026-000123  Monk Shop (Monk Club) orders
 */
export const RECEIPT_SERIES = {
  POS: 'RCP',
  MASSAGE: 'MSG',
  EXHIBITION: 'EXR',
  CLUB: 'MCR',
} as const;
export type ReceiptSeries = (typeof RECEIPT_SERIES)[keyof typeof RECEIPT_SERIES];

export const RECEIPT_PATTERN = /^(RCP|MSG|EXR|MCR)-(\d{4})-(\d{6,})$/;

type Tx = Prisma.TransactionClient;

/** The year in Kampala, so a sale at 01:00 on 1 January is numbered in the new year. */
const kampalaYear = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', year: 'numeric' }).format(d));

export const formatReceipt = (series: ReceiptSeries, year: number, n: number) => `${series}-${year}-${String(n).padStart(6, '0')}`;

/**
 * Takes the next receipt number. Call it inside the transaction that saves the
 * sale: the counter row is locked until that transaction ends, so two tills can
 * never get the same number, and a sale that fails gives its number back.
 *
 * LAST_INSERT_ID(expr) is per connection, and a transaction always runs on one
 * connection, so the SELECT reads the value this statement set.
 */
export const nextReceiptNumber = async (tx: Tx, series: ReceiptSeries, when = new Date()): Promise<string> => {
  const year = kampalaYear(when);
  await tx.$executeRaw`INSERT INTO receipt_sequences (series, year, \`last\`, updatedAt) VALUES (${series}, ${year}, LAST_INSERT_ID(1), CURRENT_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE \`last\` = LAST_INSERT_ID(\`last\` + 1), updatedAt = CURRENT_TIMESTAMP(3)`;
  const rows = await tx.$queryRaw<Array<{ n: bigint | number }>>`SELECT LAST_INSERT_ID() AS n`;
  const n = Number(rows[0]?.n ?? 0);
  if (!n) throw new Error('Could not take a receipt number');
  return formatReceipt(series, year, n);
};

/** For code that is not already in a transaction. */
export const takeReceiptNumber = (prisma: PrismaClient, series: ReceiptSeries) => prisma.$transaction((tx) => nextReceiptNumber(tx, series));
