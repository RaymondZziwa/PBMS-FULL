import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import type { MarzStatus } from './marz.client';

export type MarzPurpose = 'POS_SALE' | 'CLUB_REGISTRATION' | 'CLUB_ORDER' | 'WITHDRAWAL' | 'SEND_MONEY' | 'CLUB_PAYOUT' | 'BILL_PAYMENT';

export type LedgerEntry = {
  direction: 'IN' | 'OUT';
  kind: 'COLLECTION' | 'SEND_MONEY' | 'BANK_TRANSFER' | 'BILL_PAYMENT';
  purpose: MarzPurpose;
  reference: string;
  amount: number;
  status?: MarzStatus;
  marzId?: string | null;
  charge?: number | null;
  phone?: string | null;
  provider?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
  description?: string | null;
  counterparty?: string | null;
  failureReason?: string | null;
  walletId?: number | null;
  channelId?: number | null;
  saleId?: number | null;
  clubPaymentId?: number | null;
  withdrawHistoryId?: number | null;
  initiatedById?: number | null;
  settled?: boolean;
  lastResponse?: unknown;
};

const json = (v: unknown) => (v === undefined ? undefined : v === null ? Prisma.JsonNull : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));

/**
 * The record of every MarzPay transaction. Writing here never blocks a payment:
 * if the ledger write fails we log it and carry on.
 */
@Injectable()
export class MarzLedgerService {
  private readonly logger = new Logger('MarzLedger');

  constructor(private readonly prisma: PrismaService) {}

  async record(e: LedgerEntry) {
    try {
      const { lastResponse, ...rest } = e;
      return await this.prisma.marzTransaction.upsert({
        where: { reference: e.reference },
        create: { ...rest, status: e.status ?? 'PENDING', lastResponse: json(lastResponse), completedAt: e.status === 'COMPLETED' ? new Date() : null },
        update: { ...rest, lastResponse: json(lastResponse) },
      });
    } catch (err) {
      this.logger.error(`Could not record ${e.purpose} ${e.reference}: ${(err as Error).message}`);
      return null;
    }
  }

  /** Update by our reference (or MarzPay's id). Returns the row, or null if unknown. */
  async update(
    key: { reference?: string | null; marzId?: string | null; id?: number },
    data: { status?: MarzStatus; marzId?: string | null; providerTransactionId?: string | null; failureReason?: string | null; charge?: number | null; lastResponse?: unknown; callbackPayload?: unknown; settled?: boolean },
  ) {
    const row = await this.find(key);
    if (!row) return null;
    const { lastResponse, callbackPayload, ...rest } = data;
    try {
      return await this.prisma.marzTransaction.update({
        where: { id: row.id },
        data: {
          ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
          ...(lastResponse !== undefined ? { lastResponse: json(lastResponse) } : {}),
          ...(callbackPayload !== undefined ? { callbackPayload: json(callbackPayload) } : {}),
          ...(data.status && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(data.status) && !row.completedAt ? { completedAt: new Date() } : {}),
        },
      });
    } catch (err) {
      this.logger.error(`Could not update ledger ${row.reference}: ${(err as Error).message}`);
      return row;
    }
  }

  find(key: { reference?: string | null; marzId?: string | null; id?: number }) {
    if (key.id) return this.prisma.marzTransaction.findUnique({ where: { id: key.id } });
    const or: Prisma.MarzTransactionWhereInput[] = [];
    if (key.reference) or.push({ reference: key.reference }, { marzId: key.reference });
    if (key.marzId) or.push({ marzId: key.marzId }, { reference: key.marzId });
    return or.length ? this.prisma.marzTransaction.findFirst({ where: { OR: or } }) : Promise.resolve(null);
  }

  /**
   * Claim a transaction for settling (sale completed, wallet refunded…).
   * Only the first caller gets true, so a repeated callback can't settle twice.
   */
  async claim(id: number) {
    const r = await this.prisma.marzTransaction.updateMany({ where: { id, settled: false }, data: { settled: true } });
    return r.count === 1;
  }

  async release(id: number) {
    await this.prisma.marzTransaction.updateMany({ where: { id }, data: { settled: false } });
  }
}
