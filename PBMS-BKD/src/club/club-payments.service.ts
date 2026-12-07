import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClubMember, ClubPayment, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from 'src/prisma/prisma.service';
import { forgetMember } from './club-auth';
import { ClubNotifyService } from './club-notify.service';
import { chargeFor, clubFees, fullName, normalisePhone } from './club.constants';
import { MarzClient, MarzError, normaliseStatus } from 'src/payments/marz/marz.client';
import { MarzLedgerService } from 'src/payments/marz/marz-ledger.service';

type MarzCallback = {
  event_type?: string;
  transaction?: { reference?: string; status?: string; provider_reference?: string };
  collection?: { amount?: number | string | { total?: number | string; raw?: number | string } };
};

const SUCCESS = ['completed', 'success', 'successful'];
const FAILED = ['failed', 'cancelled', 'canceled', 'rejected', 'expired'];

/**
 * Club payments through MarzPay.
 *
 * The member pays exactly the price. The club wallet receives the price less
 * the mobile money charge (default 4%: MarzPay 3% + service 1%), paid by the club. A payment is credited once (the `credited` flag is flipped in
 * the same transaction as the wallet update), so a repeated callback can't pay twice.
 *
 * MarzPay settings are shared with the rest of PBMS (see src/payments/marz/marz.client.ts).
 * CLUB_API_PUBLIC_URL (e.g. https://pbmsapi.megaerpug.com) lets MarzPay call us back;
 * without it, payments are still confirmed by asking MarzPay for their status.
 * Every payment is also written to the MarzPay ledger (Finance → Transactions).
 */
@Injectable()
export class ClubPaymentsService implements OnModuleInit {
  private readonly logger = new Logger(ClubPaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifier: ClubNotifyService,
    private readonly marz: MarzClient,
    private readonly ledger: MarzLedgerService,
  ) {}

  /**
   * Test mode: CLUB_SIMULATE_PAYMENTS=success (or =fail) in .env makes registration
   * payments complete by themselves a few seconds after the member taps Pay,
   * without contacting MarzPay or charging anyone. Ignored when NODE_ENV=production.
   */
  private simulation(): 'success' | 'failed' | null {
    if (process.env.NODE_ENV === 'production') return null;
    const v = String(this.config.get('CLUB_SIMULATE_PAYMENTS') ?? process.env.CLUB_SIMULATE_PAYMENTS ?? '').trim().toLowerCase();
    return v === 'success' || v === 'true' ? 'success' : v === 'fail' || v === 'failed' ? 'failed' : null;
  }

  /** Says at start-up whether club payments are real or simulated (and why). */
  onModuleInit() {
    const asked = String(this.config.get('CLUB_SIMULATE_PAYMENTS') ?? process.env.CLUB_SIMULATE_PAYMENTS ?? '').trim();
    const mode = this.simulation();
    if (mode) this.logger.warn(`Club payments are SIMULATED (CLUB_SIMULATE_PAYMENTS=${asked}): nothing is charged, payments ${mode === 'success' ? 'succeed' : 'fail'} after ~5 s.`);
    else if (asked) this.logger.warn(`CLUB_SIMULATE_PAYMENTS=${asked} is ignored because NODE_ENV=production. Club payments go to MarzPay.`);
    else this.logger.log(this.marzConfigured() ? 'Club payments use MarzPay.' : 'Club payments are off: MarzPay keys are not set (set CLUB_SIMULATE_PAYMENTS=success to test).');
  }

  private marzConfigured() {
    return this.marz.configured;
  }

  /** Where MarzPay should report back, or undefined (then we ask MarzPay for the status instead). */
  private callbackUrl(path: 'collection' | 'payout') {
    const base = this.config.get<string>('CLUB_API_PUBLIC_URL') ?? this.config.get<string>('MARZ_CALLBACK_URL')?.replace(/\/api\/.*$/, '');
    if (!base || !/^https:\/\//.test(base)) return undefined;
    return `${base.replace(/\/$/, '')}/api/club/payments/${path}-callback`;
  }

  /** The club wallet, created the first time it's needed. */
  async wallet(tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const found = await tx.wallet.findFirst({ where: { isForClub: true } });
    return found ?? tx.wallet.create({ data: { name: 'Amatugunda Monk Club', purpose: 'Club registration fees and marketplace payments', isForClub: true, canBeDeleted: false } });
  }

  quote() {
    return { status: 200, data: chargeFor(clubFees().registration), message: 'Registration charge' };
  }

  // ---------------------------------------------------------------- member: pay the registration fee

  async startRegistration(m: ClubMember, phoneInput: unknown) {
    if (m.status !== 'AWAITING_PAYMENT') throw new ConflictException(m.status === 'ACTIVE' ? 'Your membership is already active' : 'Your membership cannot be paid for right now');
    return this.startCollection(m, { purpose: 'REGISTRATION', base: clubFees().registration, phoneInput, description: `Initial Monk Package${m.memberNumber ? ` · member no. ${m.memberNumber}` : ''}` });
  }

  /**
   * Asks MarzPay to collect `base` (exactly, no charges added) from the member's phone (or simulates it).
   * Used for the registration fee and for marketplace orders.
   */
  async startCollection(m: ClubMember, opts: { purpose: 'REGISTRATION' | 'ORDER'; base: number; phoneInput: unknown; description: string; orderId?: number }) {
    const simulate = this.simulation();
    if (!simulate && !this.marzConfigured()) throw new ServiceUnavailableException('Mobile money payments are not available yet. Please try again later.');
    const phone = normalisePhone(opts.phoneInput ?? m.phone1);
    if (!phone || !phone.startsWith('+256')) throw new BadRequestException({ statusCode: 400, message: 'Enter an MTN or Airtel Uganda number', field: 'phone' });

    // One payment at a time: reuse a recent pending one instead of prompting twice.
    const recent = await this.prisma.clubPayment.findFirst({
      where: { memberId: m.id, purpose: opts.purpose, orderId: opts.orderId ?? null, status: 'PENDING', createdAt: { gt: new Date(Date.now() - 2 * 60_000) } },
    });
    if (recent) return { status: 200, data: this.publicPayment(recent), message: 'A payment request is already on your phone. Approve it to continue.' };

    const c = chargeFor(opts.base);
    const reference = randomUUID();
    const payment = await this.prisma.clubPayment.create({
      data: { memberId: m.id, memberName: fullName(m), purpose: opts.purpose, orderId: opts.orderId ?? null, baseAmount: c.base, marzFee: c.marzFee, serviceFee: c.serviceFee, totalCharged: c.total, phone, reference },
    });

    const entry = {
      direction: 'IN' as const,
      kind: 'COLLECTION' as const,
      purpose: opts.purpose === 'ORDER' ? ('CLUB_ORDER' as const) : ('CLUB_REGISTRATION' as const),
      reference,
      amount: c.total,
      charge: c.marzFee + c.serviceFee,
      phone,
      description: opts.description,
      counterparty: fullName(m),
      clubPaymentId: payment.id,
    };

    if (simulate) {
      await this.ledger.record({ ...entry, description: `${opts.description} (test, no money moved)`, status: 'PENDING' });
      this.logger.warn(`Club payment ${payment.id} is SIMULATED (CLUB_SIMULATE_PAYMENTS=${simulate}). No money is collected.`);
      return { status: 200, data: this.publicPayment(payment), message: 'Test mode: this payment will complete by itself in a few seconds.' };
    }

    try {
      const res = await this.marz.collect({ amount: c.total, phone, reference, description: opts.description, callbackUrl: this.callbackUrl('collection') });
      await this.ledger.record({ ...entry, marzId: res.uuid, provider: res.provider, status: res.status, lastResponse: res.raw });
    } catch (e) {
      const msg = e instanceof MarzError ? e.message : (e as Error).message;
      await this.prisma.clubPayment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureNote: String(msg).slice(0, 250), completedAt: new Date() } });
      await this.ledger.record({ ...entry, status: 'FAILED', failureReason: String(msg).slice(0, 250), lastResponse: e instanceof MarzError ? e.body : null, settled: true });
      this.logger.error(`MarzPay collection failed for club payment ${payment.id}: ${msg}`);
      // Tell the member something useful (wrong number, service down…) instead of a generic error.
      const forMember = e instanceof MarzError && e.code && ['INVALID_PHONE_NUMBER', 'SERVICE_NOT_AVAILABLE', 'PENDING_WITHDRAWAL_EXISTS'].includes(e.code)
        ? e.message
        : e instanceof MarzError && e.httpStatus === 422
          ? `MarzPay did not accept the request: ${e.message}`
          : 'We couldn\'t send the payment request. Check the number and try again.';
      throw new BadRequestException({ statusCode: 400, message: forMember, field: 'phone' });
    }
    return { status: 200, data: this.publicPayment(payment), message: 'Check your phone and enter your PIN to approve the payment.' };
  }

  /** What the member's app sees: no MarzPay reference (it's what proves a callback is genuine). */
  private publicPayment(p: ClubPayment) {
    return { id: p.id, purpose: p.purpose, orderId: p.orderId, status: p.status, totalCharged: Number(p.totalCharged), baseAmount: Number(p.baseAmount), marzFee: Number(p.marzFee), serviceFee: Number(p.serviceFee), phone: p.phone, createdAt: p.createdAt, completedAt: p.completedAt, failureNote: p.failureNote };
  }

  async paymentStatus(m: ClubMember, id: number) {
    let p = await this.prisma.clubPayment.findFirst({ where: { id, memberId: m.id } });
    if (!p) throw new NotFoundException('Payment not found');
    // If no callback came yet, ask MarzPay directly (when a status URL is set).
    if (p.status === 'PENDING') {
      // Test mode: settle a few seconds after the request, as if the member approved it.
      const simulate = this.simulation();
      const status = simulate ? (Date.now() - p.createdAt.getTime() > 5000 ? simulate : null) : await this.lookup(p.reference);
      if (status) await this.settle(p.reference, status, simulate ? 'SIMULATED' : null, simulate ? 'simulation' : 'status check');
      p = await this.prisma.clubPayment.findUniqueOrThrow({ where: { id } });
      // Give up after 15 minutes without an answer.
      if (p.status === 'PENDING' && Date.now() - p.createdAt.getTime() > 15 * 60_000) {
        p = await this.prisma.clubPayment.update({ where: { id }, data: { status: 'FAILED', failureNote: 'No confirmation from the mobile money provider', completedAt: new Date() } });
        await this.ledger.update({ reference: p.reference }, { status: 'FAILED', failureReason: 'No confirmation from the mobile money provider', settled: true });
      }
    }
    const member = await this.prisma.clubMember.findUniqueOrThrow({ where: { id: m.id }, select: { status: true } });
    return { status: 200, data: { payment: this.publicPayment(p), memberStatus: member.status }, message: 'Payment status' };
  }

  async myPayments(m: ClubMember) {
    const rows = await this.prisma.clubPayment.findMany({ where: { memberId: m.id }, orderBy: { createdAt: 'desc' }, take: 50 });
    return { status: 200, data: rows.map((r) => this.publicPayment(r)), message: 'Payments' };
  }

  // ---------------------------------------------------------------- MarzPay → us

  /**
   * Asks MarzPay how a collection went (GET /collect-money/{uuid}).
   * Returns 'success' | 'failed' | null (still going, unknown or not reachable).
   */
  private async lookup(reference: string): Promise<'success' | 'failed' | null> {
    if (!this.marzConfigured()) return null;
    const row = await this.ledger.find({ reference });
    if (!row?.marzId) return null;
    try {
      const res = await this.marz.collectionStatus(row.marzId);
      if (res.providerTransactionId) await this.ledger.update({ id: row.id }, { providerTransactionId: res.providerTransactionId });
      return res.status === 'COMPLETED' ? 'success' : res.status === 'FAILED' || res.status === 'CANCELLED' ? 'failed' : null;
    } catch (e) {
      this.logger.warn(`MarzPay status check for ${reference} failed: ${(e as Error).message}`);
      return null;
    }
  }

  /**
   * Used by Finance → Transactions and the background check: settle a club
   * payment or payout from MarzPay's current status.
   */
  async refresh(reference: string) {
    const payment = await this.prisma.clubPayment.findUnique({ where: { reference } });
    if (payment) {
      if (payment.status !== 'PENDING') return;
      const simulate = this.simulation();
      const status = simulate ? (Date.now() - payment.createdAt.getTime() > 5000 ? simulate : null) : await this.lookup(reference);
      if (status) await this.settle(reference, status, simulate ? 'SIMULATED' : null, simulate ? 'simulation' : 'status check');
      else if (Date.now() - payment.createdAt.getTime() > 15 * 60_000) {
        await this.prisma.clubPayment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureNote: 'No confirmation from the mobile money provider', completedAt: new Date() } });
        await this.ledger.update({ reference }, { status: 'FAILED', failureReason: 'No confirmation from the mobile money provider', settled: true });
      }
      return;
    }
    const payout = await this.prisma.clubPayout.findUnique({ where: { reference } });
    if (payout && payout.status === 'PENDING' && this.marzConfigured()) {
      try {
        const res = await this.marz.bankTransferStatus(reference);
        if (res.status === 'COMPLETED' || res.status === 'FAILED' || res.status === 'CANCELLED') await this.applyPayout(reference, res.status === 'COMPLETED' ? 'SUCCESSFUL' : 'FAILED', res.raw);
      } catch (e) {
        this.logger.warn(`Club payout status check for ${reference} failed: ${(e as Error).message}`);
      }
    }
  }

  async collectionCallback(input: MarzCallback & { data?: MarzCallback }) {
    // Dashboard webhooks wrap the payload in `data`; direct callbacks don't.
    const body: MarzCallback = input?.transaction ? input : (input?.data ?? input);
    const reference = body?.transaction?.reference;
    const raw = String(body?.transaction?.status ?? '').toLowerCase();
    if (!reference) return { status: 'ignored' };
    const payment = await this.prisma.clubPayment.findUnique({ where: { reference } });
    if (!payment) return { status: 'ignored' }; // not a club payment

    let outcome: 'success' | 'failed' | null = SUCCESS.includes(raw) ? 'success' : FAILED.includes(raw) ? 'failed' : null;
    if (!outcome) return { status: 'pending' };

    // Don't take the callback's word for money: confirm with MarzPay when we can,
    // and check the amount. The reference is never shown to members, so it can't be guessed.
    const confirmed = await this.lookup(reference);
    if (confirmed) outcome = confirmed;
    const a = body?.collection?.amount;
    const paid = Number(typeof a === 'object' && a !== null ? (a.raw ?? a.total) : a);
    if (outcome === 'success' && Number.isFinite(paid) && paid > 0 && paid + 0.5 < Number(payment.totalCharged)) {
      this.logger.error(`Club payment ${payment.id}: MarzPay reported ${paid}, expected ${payment.totalCharged}. Not credited.`);
      outcome = 'failed';
    }
    await this.settle(reference, outcome, body?.transaction?.provider_reference ?? null, 'callback');
    return { status: 'ok' };
  }

  /** Marks the payment and, on success, credits the wallet and activates the member, exactly once. */
  private async settle(reference: string, outcome: 'success' | 'failed', providerRef: string | null, source: string) {
    let paidOrderId: number | null = null;
    const result = await this.prisma.$transaction(async (tx) => {
      const p = await tx.clubPayment.findUnique({ where: { reference } });
      if (!p || p.credited || p.status !== 'PENDING') return null;
      if (outcome === 'failed') {
        await tx.clubPayment.update({ where: { id: p.id }, data: { status: 'FAILED', providerRef, failureNote: 'The payment was not completed', completedAt: new Date() } });
        return 'failed' as const;
      }
      // Claim the payment first: a second callback racing us finds credited = true and stops.
      const claimed = await tx.clubPayment.updateMany({ where: { id: p.id, credited: false }, data: { status: 'SUCCESSFUL', credited: true, providerRef, completedAt: new Date() } });
      if (claimed.count !== 1) return null;
      const wallet = await this.wallet(tx);
      await tx.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: p.baseAmount } } });
      // Marketplace order paid by mobile money: mark it paid and place it.
      if (p.purpose === 'ORDER' && p.orderId) {
        await tx.clubOrder.updateMany({ where: { id: p.orderId }, data: { paid: true } });
        await tx.clubOrder.updateMany({ where: { id: p.orderId, status: 'AWAITING_PAYMENT' }, data: { status: 'PLACED' } });
        paidOrderId = p.orderId;
        return true as const;
      }
      if (p.memberId && p.purpose === 'REGISTRATION') {
        const m = await tx.clubMember.findUnique({ where: { id: p.memberId } });
        if (m && m.status === 'AWAITING_PAYMENT') {
          return tx.clubMember.update({ where: { id: m.id }, data: { status: 'ACTIVE', activatedAt: new Date() } });
        }
      }
      return true as const;
    });
    this.logger.log(`Club payment ${reference} settled as ${outcome} (${source})`);
    if (result !== null) {
      await this.ledger.update({ reference }, outcome === 'success'
        ? { status: 'COMPLETED', settled: true, ...(providerRef && providerRef !== 'SIMULATED' ? { providerTransactionId: providerRef } : {}) }
        : { status: 'FAILED', settled: true, failureReason: 'The payment was not completed' });
    }
    // Monk Shop order paid: send the member their receipt.
    if (paidOrderId) {
      const o = await this.prisma.clubOrder.findUnique({ where: { id: paidOrderId }, include: { member: true } });
      if (o?.member) {
        void this.notifier.notify(o.member, {
          subject: `Receipt ${o.receiptNumber ?? o.orderNumber}: payment received`,
          lines: [`We received UGX ${Math.round(Number(o.total)).toLocaleString('en-US')} for your Monk Shop order ${o.orderNumber}. It is now being prepared.`],
          facts: { 'Receipt number': o.receiptNumber ?? '—', 'Order number': o.orderNumber, 'Deliver to': o.deliveryAddress },
        });
      }
    }
    if (result && result !== 'failed' && result !== true) {
      forgetMember(result.id);
      await this.notifier.notify(result, {
        subject: 'Welcome to Amatugunda Monk Club',
        lines: ['We received your payment for the initial Monk Package. Your membership is now active.'],
        facts: { ...(result.memberNumber ? { 'Member number': String(result.memberNumber) } : {}), 'Card number': result.cardNumber ?? '' },
      });
    }
  }

  // ---------------------------------------------------------------- staff: wallet

  async walletSummary(q: { page?: string }) {
    const wallet = await this.wallet();
    const page = Math.max(1, Number(q.page) || 1);
    const take = 30;
    const [payments, totalPayments, sums, payouts, channels] = await Promise.all([
      this.prisma.clubPayment.findMany({ orderBy: { createdAt: 'desc' }, skip: (page - 1) * take, take }),
      this.prisma.clubPayment.count(),
      this.prisma.clubPayment.aggregate({ where: { status: 'SUCCESSFUL' }, _sum: { baseAmount: true, marzFee: true, serviceFee: true, totalCharged: true }, _count: { _all: true } }),
      this.prisma.clubPayout.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
      this.prisma.withdrawChannel.findMany({ where: { type: 'BANK_TRANSFER', isVerified: true }, select: { id: true, name: true, bank: true, accountNumber: true } }),
    ]);
    const paidOut = await this.prisma.clubPayout.aggregate({ where: { status: { in: ['PENDING', 'SUCCESSFUL'] } }, _sum: { amount: true } });
    return {
      status: 200,
      data: {
        wallet: { id: wallet.id, name: wallet.name, balance: Number(wallet.balance) },
        totals: {
          received: Number(sums._sum.baseAmount ?? 0),
          marzFees: Number(sums._sum.marzFee ?? 0),
          serviceFees: Number(sums._sum.serviceFee ?? 0),
          charged: Number(sums._sum.totalCharged ?? 0),
          successfulPayments: sums._count._all,
          paidOut: Number(paidOut._sum.amount ?? 0),
        },
        fees: clubFees(),
        payments: { rows: payments.map((p) => ({ ...p, baseAmount: Number(p.baseAmount), marzFee: Number(p.marzFee), serviceFee: Number(p.serviceFee), totalCharged: Number(p.totalCharged), reference: undefined })), total: totalPayments, page, pageSize: take },
        payouts: payouts.map((p) => ({ ...p, reference: undefined, amount: Number(p.amount), channel: channels.find((c) => c.id === p.channelId) ?? null })),
        channels: channels.map((c) => ({ ...c, accountNumber: c.accountNumber ? `•••• ${c.accountNumber.slice(-4)}` : null })),
        transfersConfigured: this.marzConfigured(),
      },
      message: 'Club wallet',
    };
  }

  /** Sends money from the club wallet to a verified company bank account via MarzPay. */
  async payout(body: { amount?: unknown; channelId?: unknown; description?: unknown }, staffId: number) {
    const amount = Math.round(Number(body.amount));
    const channelId = Number(body.channelId);
    if (!Number.isFinite(amount) || amount < 1000) throw new BadRequestException({ statusCode: 400, message: 'Enter an amount of at least UGX 1,000', field: 'amount' });
    const channel = await this.prisma.withdrawChannel.findUnique({ where: { id: channelId } });
    if (!channel || channel.type !== 'BANK_TRANSFER' || !channel.isVerified) throw new BadRequestException({ statusCode: 400, message: 'Choose a verified bank account', field: 'channelId' });
    if (!this.marzConfigured()) throw new ServiceUnavailableException('Bank transfers are not set up yet (MarzPay keys are missing).');
    const description = String(body.description ?? '').trim().slice(0, 200) || 'Monk Club wallet transfer';

    // Take the money out first (only if the balance covers it), then ask MarzPay; put it back if that fails.
    const wallet = await this.wallet();
    const taken = await this.prisma.wallet.updateMany({ where: { id: wallet.id, balance: { gte: amount } }, data: { balance: { decrement: amount } } });
    if (taken.count !== 1) throw new ConflictException({ statusCode: 409, message: 'The wallet balance is too low for this amount', field: 'amount' });

    let reference: string;
    const entry = {
      direction: 'OUT' as const,
      kind: 'BANK_TRANSFER' as const,
      purpose: 'CLUB_PAYOUT' as const,
      amount,
      bankName: channel.bank,
      accountNumber: channel.accountNumber,
      accountName: channel.name,
      description,
      counterparty: channel.name,
      walletId: wallet.id,
      channelId,
      initiatedById: staffId,
    };
    try {
      const res = await this.marz.bankTransfer({ amount, description, bankName: channel.bank ?? '', accountNumber: channel.accountNumber ?? '', accountName: channel.name });
      reference = res.reference;
      await this.ledger.record({ ...entry, reference, marzId: reference, charge: res.charge, status: res.status, lastResponse: res.raw });
    } catch (e) {
      await this.prisma.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: amount } } });
      const msg = (e as Error).message;
      await this.ledger.record({ ...entry, reference: `failed-${randomUUID()}`, status: 'FAILED', failureReason: msg.slice(0, 250), lastResponse: e instanceof MarzError ? e.body : null });
      this.logger.error(`Club payout failed: ${msg}`);
      throw new BadRequestException(`The bank transfer could not be started: ${msg} Nothing was taken from the wallet.`);
    }

    const payout = await this.prisma.clubPayout.create({ data: { amount, channelId, description, reference, requestedBy: staffId } });
    return { status: 200, data: { ...payout, amount }, message: `Transfer of UGX ${amount.toLocaleString('en-US')} started` };
  }

  async payoutCallback(input: MarzCallback & { bank_transfer?: { reference?: string; status?: string }; data?: MarzCallback & { bank_transfer?: { reference?: string; status?: string } } }) {
    const body = input?.transaction || input?.bank_transfer ? input : (input?.data ?? input);
    const reference = body?.bank_transfer?.reference ?? body?.transaction?.reference;
    if (!reference) return { status: 'ignored' };
    // Confirm with MarzPay rather than trusting the callback.
    let status = normaliseStatus(body?.bank_transfer?.status ?? body?.transaction?.status);
    try {
      if (this.marzConfigured()) status = (await this.marz.bankTransferStatus(reference)).status ?? status;
    } catch {
      /* keep the callback's word */
    }
    const outcome = status === 'COMPLETED' ? 'SUCCESSFUL' : status === 'FAILED' || status === 'CANCELLED' ? 'FAILED' : null;
    if (!outcome) return { status: 'pending' };
    await this.applyPayout(reference, outcome, body);
    return { status: 'ok' };
  }

  private async applyPayout(reference: string, outcome: 'SUCCESSFUL' | 'FAILED', payload: unknown) {
    let changed = false;
    await this.prisma.$transaction(async (tx) => {
      const p = await tx.clubPayout.findUnique({ where: { reference } });
      if (!p || p.status !== 'PENDING') return;
      const moved = await tx.clubPayout.updateMany({ where: { id: p.id, status: 'PENDING' }, data: { status: outcome, completedAt: new Date() } });
      if (moved.count !== 1) return;
      changed = true;
      // A failed transfer goes back into the wallet.
      if (outcome === 'FAILED') {
        const wallet = await this.wallet(tx);
        await tx.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: p.amount } } });
      }
    });
    if (changed) {
      await this.ledger.update({ reference }, outcome === 'SUCCESSFUL'
        ? { status: 'COMPLETED', settled: true, callbackPayload: payload }
        : { status: 'FAILED', settled: true, failureReason: 'The bank transfer failed; the amount went back to the club wallet', callbackPayload: payload });
    }
  }
}
