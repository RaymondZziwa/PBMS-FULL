import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type MarzTransaction } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from 'src/prisma/prisma.service';
import { MarzClient, MarzError, toE164 } from 'src/payments/marz/marz.client';
import { MarzLedgerService } from 'src/payments/marz/marz-ledger.service';
import { MarzSettlementService } from 'src/payments/marz/marz-settlement.service';

const bad = (field: string, message: string) => new BadRequestException({ statusCode: 400, message, field });

const PURPOSES = ['POS_SALE', 'CLUB_REGISTRATION', 'CLUB_ORDER', 'WITHDRAWAL', 'SEND_MONEY', 'CLUB_PAYOUT', 'BILL_PAYMENT'];
const STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'];

/** Finance → Transactions: every MarzPay transaction, plus paying out of a wallet. */
@Injectable()
export class TransactionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marz: MarzClient,
    private readonly ledger: MarzLedgerService,
    private readonly settlement: MarzSettlementService,
  ) {}

  // ── Listing ──────────────────────────────────────────────

  async list(q: Record<string, string | undefined>) {
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(100, Math.max(10, Number(q.pageSize) || 25));
    const where: Prisma.MarzTransactionWhereInput = {};
    if (q.status && STATUSES.includes(q.status)) where.status = q.status as never;
    if (q.status === 'OPEN') where.status = { in: ['PENDING', 'PROCESSING'] };
    if (q.purpose && PURPOSES.includes(q.purpose)) where.purpose = q.purpose;
    if (q.direction === 'IN' || q.direction === 'OUT') where.direction = q.direction;
    const from = q.from ? new Date(`${q.from}T00:00:00+03:00`) : null;
    const to = q.to ? new Date(`${q.to}T23:59:59.999+03:00`) : null;
    if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
      where.createdAt = { ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}), ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}) };
    }
    const s = String(q.search ?? '').trim();
    if (s) {
      where.OR = [
        { reference: { contains: s } },
        { marzId: { contains: s } },
        { phone: { contains: s.replace(/^0/, '') } },
        { counterparty: { contains: s } },
        { description: { contains: s } },
        { accountNumber: { contains: s } },
        ...(Number.isInteger(Number(s)) ? [{ saleId: Number(s) }] : []),
      ];
    }

    const [rows, total, sums, people] = await Promise.all([
      this.prisma.marzTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.marzTransaction.count({ where }),
      this.prisma.marzTransaction.groupBy({ by: ['direction', 'status'], where: { ...where, status: undefined }, _sum: { amount: true }, _count: { _all: true } }),
      this.prisma.employee.findMany({ select: { id: true, firstName: true, lastName: true } }),
    ]);
    const name = new Map<number, string>(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
    const sum = (dir: string, st: string[]) => sums.filter((x) => x.direction === dir && st.includes(x.status)).reduce((a, x) => a + Number(x._sum.amount ?? 0), 0);
    const count = (st: string[]) => sums.filter((x) => st.includes(x.status)).reduce((a, x) => a + x._count._all, 0);

    return {
      status: 200,
      message: 'Transactions',
      data: {
        rows: rows.map((r) => this.shape(r, name)),
        total,
        page,
        pageSize,
        totals: {
          collected: sum('IN', ['COMPLETED']),
          paidOut: sum('OUT', ['COMPLETED']),
          open: count(['PENDING', 'PROCESSING']),
          failed: count(['FAILED', 'CANCELLED']),
          completed: count(['COMPLETED']),
        },
      },
    };
  }

  private shape(r: MarzTransaction, names?: Map<number, string>) {
    return {
      ...r,
      amount: Number(r.amount),
      charge: r.charge == null ? null : Number(r.charge),
      initiatedBy: r.initiatedById ? (names?.get(r.initiatedById) ?? null) : null,
      lastResponse: undefined,
      callbackPayload: undefined,
    };
  }

  async one(id: number) {
    const r = await this.prisma.marzTransaction.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Transaction not found');
    const by = r.initiatedById ? await this.prisma.employee.findUnique({ where: { id: r.initiatedById }, select: { id: true, firstName: true, lastName: true } }) : null;
    return {
      status: 200,
      message: 'Transaction',
      data: { ...this.shape(r), initiatedBy: by ? `${by.firstName} ${by.lastName}` : null, lastResponse: r.lastResponse, callbackPayload: r.callbackPayload },
    };
  }

  /** "Check status" button: ask MarzPay now. */
  async refresh(id: number) {
    const row = await this.settlement.refresh(id);
    if (!row) throw new NotFoundException('Transaction not found');
    return { status: 200, message: `Status: ${row.status.toLowerCase()}`, data: this.shape(row) };
  }

  /** The MarzPay account balance (what can actually be paid out). */
  async marzBalance() {
    if (!this.marz.configured) return { status: 200, message: 'MarzPay is not set up', data: { configured: false } };
    try {
      return { status: 200, message: 'MarzPay balance', data: { configured: true, ...(await this.marz.balance()) } };
    } catch (e) {
      return { status: 200, message: (e as Error).message, data: { configured: true, error: (e as Error).message } };
    }
  }

  // ── POS: the waiting screen polls this ───────────────────

  async checkPaymentStatus(reference: string) {
    const row = await this.ledger.find({ reference });
    if (row && (row.status === 'PENDING' || row.status === 'PROCESSING') && Date.now() - row.createdAt.getTime() > 15_000) {
      await this.settlement.refresh(row.id);
    }
    const payment = await this.prisma.salePaymentTransactionHistory.findUnique({ where: { transaction_reference: reference } });
    if (!payment && !row) throw new NotFoundException('Payment transaction not found');
    const status = payment?.status ?? (await this.ledger.find({ reference }))?.status ?? 'PENDING';
    const label = status === 'COMPLETED' ? 'Payment completed' : status === 'FAILED' || status === 'CANCELLED' ? 'Payment failed' : 'Payment still pending';
    return { status: 200, data: { status: status === 'CANCELLED' ? 'FAILED' : status }, message: label };
  }

  // ── Paying out of a wallet ───────────────────────────────

  private async takeFromWallet(walletId: number, amount: number) {
    const wallet = await this.prisma.wallet.findUnique({ where: { id: walletId } });
    if (!wallet) throw bad('walletId', 'Choose a wallet');
    const taken = await this.prisma.wallet.updateMany({ where: { id: walletId, balance: { gte: amount } }, data: { balance: { decrement: amount } } });
    if (taken.count !== 1) throw new ConflictException({ statusCode: 409, message: `${wallet.name} only has UGX ${Number(wallet.balance).toLocaleString('en-US')}`, field: 'amount' });
    return wallet;
  }

  private async putBack(walletId: number, amount: number) {
    await this.prisma.wallet.update({ where: { id: walletId }, data: { balance: { increment: amount } } });
  }

  private readAmount(v: unknown) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < 500) throw bad('amount', 'Enter at least UGX 500');
    if (n > 50_000_000) throw bad('amount', 'That is more than MarzPay allows in one transfer');
    return n;
  }

  /**
   * Withdraw from a wallet to a verified channel: a bank account (bank transfer)
   * or a mobile money number (send money). The wallet is debited straight away
   * and refunded automatically if MarzPay reports a failure.
   */
  async withdraw(body: Record<string, unknown>, staffId: number) {
    const walletId = Number(body.walletId ?? body.internalWalletId);
    const channelId = Number(body.channelId);
    const amount = this.readAmount(body.amount);
    const description = String(body.description ?? '').trim().slice(0, 200);
    if (!Number.isInteger(walletId) || walletId <= 0) throw bad('walletId', 'Choose a wallet');
    if (!description) throw bad('description', 'Say what the withdrawal is for');
    const channel = await this.prisma.withdrawChannel.findUnique({ where: { id: channelId } });
    if (!channel) throw bad('channelId', 'Choose where the money goes');
    if (!channel.isVerified) throw bad('channelId', `${channel.name} isn't verified yet. Verify it under Withdraw Channels first.`);
    if (!this.marz.configured) throw new BadRequestException('MarzPay is not set up on this server.');

    const wallet = await this.takeFromWallet(walletId, amount);
    const reference = randomUUID();
    const isBank = channel.type === 'BANK_TRANSFER';
    const phone = isBank ? null : toE164(channel.phoneNumber);
    if (!isBank && !phone) {
      await this.putBack(walletId, amount);
      throw bad('channelId', 'This channel has no valid Uganda phone number');
    }
    const base = {
      direction: 'OUT' as const,
      kind: isBank ? ('BANK_TRANSFER' as const) : ('SEND_MONEY' as const),
      purpose: 'WITHDRAWAL' as const,
      amount,
      description,
      counterparty: channel.name,
      bankName: channel.bank,
      accountNumber: channel.accountNumber,
      accountName: isBank ? channel.name : null,
      phone,
      walletId,
      channelId,
      initiatedById: staffId,
    };

    let marzRef: string;
    let charge: number | null = null;
    let status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
    let raw: unknown;
    try {
      if (isBank) {
        const res = await this.marz.bankTransfer({ amount, description, bankName: channel.bank ?? '', accountNumber: channel.accountNumber ?? '', accountName: channel.name });
        ({ reference: marzRef, charge, status, raw } = res);
      } else {
        const res = await this.marz.sendMoney({ amount, phone: phone!, reference, description });
        marzRef = res.uuid ?? reference;
        ({ charge, status, raw } = res);
      }
    } catch (e) {
      await this.putBack(walletId, amount);
      const msg = e instanceof MarzError ? e.message : (e as Error).message;
      await this.ledger.record({ ...base, reference, status: 'FAILED', failureReason: msg.slice(0, 250), settled: true, lastResponse: e instanceof MarzError ? e.body : null });
      throw new BadRequestException(`MarzPay did not accept the withdrawal: ${msg} Nothing was taken from ${wallet.name}.`);
    }

    const history = isBank
      ? await this.prisma.withdrawHistory.create({ data: { amount, walletId, channelId, description, status: 'PENDING', reference: marzRef } })
      : null;
    const row = await this.ledger.record({ ...base, reference, marzId: marzRef, charge, status, withdrawHistoryId: history?.id ?? null, lastResponse: raw });
    return {
      status: 200,
      data: row ? this.shape(row) : { reference },
      message: isBank ? `Bank transfer of UGX ${amount.toLocaleString('en-US')} started. Banks can take a few hours.` : `UGX ${amount.toLocaleString('en-US')} is on its way to ${channel.name}.`,
    };
  }

  /** Send money from a wallet to any mobile money number. */
  async sendMoney(body: Record<string, unknown>, staffId: number) {
    const walletId = Number(body.walletId);
    const amount = this.readAmount(body.amount);
    const phone = toE164(body.phone ?? body.phone_number);
    const description = String(body.description ?? '').trim().slice(0, 200);
    const recipient = String(body.recipientName ?? '').trim().slice(0, 120) || null;
    if (!Number.isInteger(walletId) || walletId <= 0) throw bad('walletId', 'Choose a wallet');
    if (!phone) throw bad('phone', 'Enter an MTN or Airtel Uganda number');
    if (!description) throw bad('description', 'Say what the payment is for');
    if (!this.marz.configured) throw new BadRequestException('MarzPay is not set up on this server.');

    const wallet = await this.takeFromWallet(walletId, amount);
    const reference = randomUUID();
    const base = { direction: 'OUT' as const, kind: 'SEND_MONEY' as const, purpose: 'SEND_MONEY' as const, amount, phone, description, counterparty: recipient, walletId, initiatedById: staffId };
    try {
      const res = await this.marz.sendMoney({ amount, phone, reference, description });
      const row = await this.ledger.record({ ...base, reference, marzId: res.uuid, charge: res.charge, status: res.status, lastResponse: res.raw });
      return { status: 200, data: row ? this.shape(row) : { reference }, message: `UGX ${amount.toLocaleString('en-US')} is on its way to ${phone}.` };
    } catch (e) {
      await this.putBack(walletId, amount);
      const msg = e instanceof MarzError ? e.message : (e as Error).message;
      await this.ledger.record({ ...base, reference, status: 'FAILED', failureReason: msg.slice(0, 250), settled: true, lastResponse: e instanceof MarzError ? e.body : null });
      throw new BadRequestException(`MarzPay did not accept the payment: ${msg} Nothing was taken from ${wallet.name}.`);
    }
  }

  /**
   * Pay an electricity (LIGHT) or water (NWSC) bill from a wallet, for a meter
   * saved and verified under Settings → Billing Channels. The wallet is refunded
   * automatically if MarzPay reports a failure.
   */
  async payBill(body: Record<string, unknown>, staffId: number) {
    const walletId = Number(body.walletId);
    const channelId = Number(body.billingChannelId ?? body.channelId);
    const amount = this.readAmount(body.amount);
    const phone = toE164(body.phone ?? body.phoneNumber);
    if (!Number.isInteger(walletId) || walletId <= 0) throw bad('walletId', 'Choose a wallet');
    if (!phone) throw bad('phone', 'Enter an MTN or Airtel Uganda number for the receipt or token');
    const meter = await this.prisma.billingChannel.findUnique({ where: { id: channelId } });
    if (!meter) throw bad('billingChannelId', 'Choose a saved meter');
    if (!meter.isVerified) throw bad('billingChannelId', `${meter.name ?? meter.meterNumber} isn't verified yet. Verify it under Billing Channels first.`);
    if (meter.utility === 'NWSC' && !meter.area) throw bad('billingChannelId', 'This water account has no area saved. Edit it under Billing Channels.');
    if (!this.marz.configured) throw new BadRequestException('MarzPay is not set up on this server.');

    const wallet = await this.takeFromWallet(walletId, amount);
    const reference = randomUUID();
    const label = meter.utility === 'NWSC' ? 'Water bill' : 'Electricity';
    const base = {
      direction: 'OUT' as const,
      kind: 'BILL_PAYMENT' as const,
      purpose: 'BILL_PAYMENT' as const,
      amount,
      phone,
      description: `${label} · ${meter.meterNumber}`,
      counterparty: meter.name ?? (meter.utility === 'NWSC' ? 'NWSC' : 'Electricity'),
      accountNumber: meter.meterNumber,
      walletId,
      initiatedById: staffId,
    };
    try {
      const res = await this.marz.payBill({ utilityCode: meter.utility, meterNumber: meter.meterNumber, area: meter.area, amount, phone, reference, customerName: meter.name });
      const row = await this.ledger.record({ ...base, reference, marzId: res.reference !== reference ? res.reference : res.uuid, charge: res.charge, status: res.status, lastResponse: res.raw });
      return { status: 200, data: row ? this.shape(row) : { reference }, message: `${label} payment of UGX ${amount.toLocaleString('en-US')} sent.${meter.utility === 'LIGHT' ? ' The token comes by SMS to ' + phone + '.' : ''}` };
    } catch (e) {
      await this.putBack(walletId, amount);
      const msg = e instanceof MarzError ? e.message : (e as Error).message;
      await this.ledger.record({ ...base, reference, status: 'FAILED', failureReason: msg.slice(0, 250), settled: true, lastResponse: e instanceof MarzError ? e.body : null });
      throw new BadRequestException(`MarzPay did not accept the bill payment: ${msg} Nothing was taken from ${wallet.name}.`);
    }
  }

  /** Older screens call this with the MarzPay bank reference. */
  async checkBankTransferStatus(reference: string) {
    const row = await this.ledger.find({ reference });
    if (!row) throw new NotFoundException('Transfer not found');
    const fresh = (await this.settlement.refresh(row.id)) ?? row;
    return { status: 200, data: { status: fresh.status }, message: `Transfer ${fresh.status.toLowerCase()}` };
  }

  /** MarzPay callback (older URL). */
  marzCallback(body: Record<string, unknown>) {
    return this.settlement.handleCallback(body);
  }
}
