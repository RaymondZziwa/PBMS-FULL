import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import type { MarzTransaction } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { ClubPaymentsService } from 'src/club/club-payments.service';
import { isFinal, MarzClient, MarzError, normaliseStatus, type MarzStatus } from './marz.client';
import { MarzLedgerService } from './marz-ledger.service';

type Body = Record<string, any>;

/**
 * What happens when a MarzPay transaction finishes, whichever way we hear about it:
 * a callback, a "check status" click, or the background check every few minutes
 * (which also covers servers MarzPay can't reach, e.g. a laptop).
 *
 * Settling is done once per transaction (the ledger's `settled` claim), so a
 * repeated callback can't complete a sale or refund a wallet twice.
 */
@Injectable()
export class MarzSettlementService {
  private readonly logger = new Logger('MarzSettlement');
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly marz: MarzClient,
    private readonly ledger: MarzLedgerService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private club() {
    try {
      return this.moduleRef.get(ClubPaymentsService, { strict: false });
    } catch {
      return null;
    }
  }

  // ── Callbacks ────────────────────────────────────────────

  async handleCallback(input: Body) {
    // Dashboard webhooks wrap the payload in `data`; direct callbacks don't.
    const body: Body = input?.transaction || input?.bank_transfer ? input : (input?.data ?? input ?? {});
    const t: Body = body.transaction ?? {};
    const keys = [t.reference, t.provider_reference, t.uuid, body.bank_transfer?.reference, body.reference].filter((k): k is string => typeof k === 'string' && !!k);
    let row: MarzTransaction | null = null;
    for (const k of keys) {
      row = await this.ledger.find({ reference: k });
      if (row) break;
    }

    if (!row) {
      // Not in the ledger (e.g. a club payment whose ledger write failed): let the club try.
      const club = this.club();
      if (club && t.reference) {
        if (body.bank_transfer) await club.payoutCallback(body as never);
        else await club.collectionCallback(body as never);
      }
      this.logger.warn(`Callback for unknown reference(s) ${keys.join(', ') || '(none)'}`);
      return { status: 'ignored' };
    }

    await this.ledger.update({ id: row.id }, { callbackPayload: input });
    if (row.purpose.startsWith('CLUB_')) {
      const club = this.club();
      if (club) {
        if (row.purpose === 'CLUB_PAYOUT') await club.payoutCallback(body as never);
        else await club.collectionCallback(body as never);
      }
      return { status: 'ok' };
    }

    const eventStatus = normaliseStatus(String(body.event_type ?? '').split('.').pop());
    const claimed = normaliseStatus(t.status ?? body.bank_transfer?.status) ?? eventStatus;
    // Don't take a callback's word for money: ask MarzPay when we can.
    const confirmed = await this.lookup(row).catch(() => null);
    const status = confirmed?.status ?? claimed;
    if (!status) return { status: 'ignored' };
    const money = body.collection?.amount ?? t.amount;
    const reported = money == null ? null : Number(typeof money === 'object' ? (money.raw ?? money.total) : money);
    await this.apply(row, status, {
      paidAmount: confirmed?.paidAmount ?? (Number.isFinite(reported) && (reported as number) > 0 ? reported : null),
      providerTransactionId: confirmed?.providerTransactionId ?? body.collection?.provider_transaction_id ?? body.disbursement?.provider_transaction_id ?? body.bill_payment?.provider_reference ?? null,
    });
    return { status: 'ok' };
  }

  // ── Checking status ourselves ────────────────────────────

  private async lookup(row: MarzTransaction): Promise<{ status: MarzStatus | null; providerTransactionId?: string | null; raw?: unknown; paidAmount?: number | null } | null> {
    if (!this.marz.configured || !row.marzId) return null;
    if (row.kind === 'COLLECTION') {
      const r = await this.marz.collectionStatus(row.marzId);
      return { status: r.status, providerTransactionId: r.providerTransactionId, raw: r.raw, paidAmount: r.amount };
    }
    if (row.kind === 'SEND_MONEY') {
      const r = await this.marz.sendMoneyStatus(row.marzId);
      return { status: r.status, providerTransactionId: r.providerTransactionId, raw: r.raw };
    }
    if (row.kind === 'BILL_PAYMENT') {
      const r = await this.marz.billStatus(row.marzId);
      return { status: r.status, providerTransactionId: r.providerTransactionId, raw: r.raw };
    }
    const r = await this.marz.bankTransferStatus(row.marzId);
    return { status: r.status, raw: r.raw };
  }

  /** Ask MarzPay for the latest status and settle if it's final. Returns the updated row. */
  async refresh(id: number) {
    const row = await this.ledger.find({ id });
    if (!row) return null;
    if (row.purpose.startsWith('CLUB_')) {
      await this.club()?.refresh(row.reference);
      return this.ledger.find({ id });
    }
    if (isFinal(row.status as MarzStatus) && row.settled) return row;
    try {
      const res = await this.lookup(row);
      if (res?.status) await this.apply(row, res.status, { providerTransactionId: res.providerTransactionId ?? null, lastResponse: res.raw, paidAmount: res.paidAmount ?? null });
      else if (!row.marzId && Date.now() - row.createdAt.getTime() > 30 * 60_000) {
        await this.apply(row, 'FAILED', { failureReason: 'MarzPay never confirmed this transaction' });
      }
    } catch (e) {
      const msg = e instanceof MarzError ? e.message : (e as Error).message;
      this.logger.warn(`Status check for ${row.reference} failed: ${msg}`);
      if (e instanceof MarzError && e.httpStatus === 404 && Date.now() - row.createdAt.getTime() > 30 * 60_000) {
        await this.apply(row, 'FAILED', { failureReason: 'MarzPay has no record of this transaction' });
      }
    }
    return this.ledger.find({ id });
  }

  /** Every 3 minutes: check transactions still waiting (from 1 minute to 3 days old). */
  @Cron('0 */3 * * * *')
  async sweep() {
    if (this.sweeping || !this.marz.configured) return;
    this.sweeping = true;
    try {
      const now = Date.now();
      const rows = await this.prisma.marzTransaction.findMany({
        where: {
          OR: [{ status: { in: ['PENDING', 'PROCESSING'] } }, { settled: false, status: { in: ['COMPLETED', 'FAILED', 'CANCELLED'] } }],
          createdAt: { lt: new Date(now - 60_000), gt: new Date(now - 3 * 24 * 3600_000) },
        },
        orderBy: { createdAt: 'asc' },
        take: 25,
      });
      for (const r of rows) await this.refresh(r.id);
    } catch (e) {
      this.logger.error(`Background status check failed: ${(e as Error).message}`);
    } finally {
      this.sweeping = false;
    }
  }

  // ── Applying a final status ──────────────────────────────

  async apply(row: MarzTransaction, status: MarzStatus, extra: { providerTransactionId?: string | null; failureReason?: string | null; lastResponse?: unknown; paidAmount?: number | null } = {}) {
    await this.ledger.update({ id: row.id }, {
      status,
      ...(extra.providerTransactionId ? { providerTransactionId: extra.providerTransactionId } : {}),
      ...(extra.failureReason ? { failureReason: extra.failureReason } : status === 'FAILED' || status === 'CANCELLED' ? { failureReason: row.failureReason ?? (status === 'CANCELLED' ? 'Cancelled' : 'The provider reported a failure') } : {}),
      ...(extra.lastResponse !== undefined ? { lastResponse: extra.lastResponse } : {}),
    });
    if (!isFinal(status)) return;
    if (status === 'COMPLETED' && row.kind === 'COLLECTION' && extra.paidAmount != null && extra.paidAmount + 0.5 < Number(row.amount)) {
      this.logger.error(`${row.reference}: MarzPay reports UGX ${extra.paidAmount}, expected ${Number(row.amount)}. Not completed.`);
      await this.ledger.update({ id: row.id }, { status: 'FAILED', failureReason: `Only UGX ${extra.paidAmount.toLocaleString('en-US')} of UGX ${Number(row.amount).toLocaleString('en-US')} was paid` });
      status = 'FAILED';
    }
    if (!(await this.ledger.claim(row.id))) return; // already settled

    try {
      if (row.purpose === 'POS_SALE') await this.settleSale(row, status);
      else if (row.purpose === 'WITHDRAWAL' || row.purpose === 'SEND_MONEY' || row.purpose === 'BILL_PAYMENT') await this.settlePayout(row, status);
      this.logger.log(`${row.purpose} ${row.reference} settled as ${status}`);
    } catch (e) {
      // Let the next check try again.
      await this.ledger.release(row.id);
      this.logger.error(`Settling ${row.purpose} ${row.reference} failed: ${(e as Error).message}`);
    }
  }

  /** POS mobile money: complete the sale (wallet + stock) or mark it failed. */
  private async settleSale(row: MarzTransaction, status: MarzStatus) {
    const ok = status === 'COMPLETED';
    await this.prisma.salePaymentTransactionHistory.updateMany({
      where: { transaction_reference: row.reference },
      data: { status: ok ? 'COMPLETED' : 'FAILED', transaction_completed_at: new Date() },
    });
    const payments = await this.prisma.salePayments.findMany({ where: { referenceId: row.reference } });
    const saleId = row.saleId ?? payments[0]?.saleId;
    if (!saleId) return;
    const sale = await this.prisma.sale.findUnique({ where: { id: saleId } });
    if (!sale) return;

    if (!ok) {
      await this.prisma.sale.update({ where: { id: saleId }, data: { saleStatus: 'FAILED' } });
      return;
    }
    if (sale.saleStatus === 'SUCCESSFUL') return;

    const momo = payments.filter((p) => p.paymentMethod === 'MTN_MOMO' || p.paymentMethod === 'AIRTEL_MOMO').reduce((a, p) => a + Number(p.amount), 0);
    // The business pays the mobile money charge: the wallet gets the payment less it.
    // (Older sales charged the customer on top: amount = momo + charge, so nothing is deducted.)
    const businessCharge = Math.max(0, Number(row.charge ?? 0) - Math.max(0, Number(row.amount) - momo));
    const credit = Math.max(0, momo - businessCharge);
    const shortages: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const wallet = await tx.wallet.findFirst({ where: { isForSales: true } });
      if (wallet && credit > 0) await tx.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: credit } } });
      await tx.sale.update({ where: { id: saleId }, data: { saleStatus: 'SUCCESSFUL' } });
      // The customer has paid, so the goods leave the store now.
      const items = (Array.isArray(sale.items) ? sale.items : []) as Array<{ id: number; unitId: number; quantity: number; name?: string }>;
      for (const it of items) {
        const taken = await tx.productInventory.updateMany({
          where: { storeId: sale.storeId, itemId: Number(it.id), unitId: Number(it.unitId), qty: { gte: Number(it.quantity) } },
          data: { qty: { decrement: Number(it.quantity) } },
        });
        if (!taken.count) shortages.push(it.name ?? `item ${it.id}`);
      }
    });
    if (shortages.length) {
      await this.ledger.update({ id: row.id }, { failureReason: `Paid, but the store didn't have enough ${shortages.join(', ')} to deduct. Check stock.` });
    }
  }

  /** Withdrawal, send money or bill payment: confirm it, or put the money back in the wallet if it failed. */
  private async settlePayout(row: MarzTransaction, status: MarzStatus) {
    const ok = status === 'COMPLETED';
    if (row.withdrawHistoryId) {
      await this.prisma.withdrawHistory.updateMany({ where: { id: row.withdrawHistoryId }, data: { status: ok ? 'COMPLETED' : 'FAILED', transaction_completed_at: new Date() } });
    }
    if (!ok && row.walletId) {
      await this.prisma.wallet.update({ where: { id: row.walletId }, data: { balance: { increment: row.amount } } });
      await this.ledger.update({ id: row.id }, { failureReason: `${row.failureReason ?? 'The transfer failed'}. The amount went back to the wallet.` });
    }
  }
}
