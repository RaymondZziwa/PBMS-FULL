import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentMethodType, Prisma } from '@prisma/client';
import { isFullAccess, type AuthenticatedUser } from 'src/auth/permissions';
import { cleanText, invalid, optionalId, requireText, toId, toNumber } from 'src/inventory/inventory.helpers';
import { PrismaService } from 'src/prisma/prisma.service';
import { nextReceiptNumber, RECEIPT_SERIES } from 'src/receipts/receipt-numbers';
import { paymentStatusFor } from 'src/sales/paymentStatus';
import { ExhibitionStoreService } from './exhibitionStore.service';
import {
  assertCanWork,
  canWorkAt,
  EXPO_PAYMENT_METHODS,
  loadExhibition,
  METHOD_LABEL,
  money,
  num,
  personName,
  storeOf,
  walkInClientId,
  type ExpoPaymentMethod,
} from './exhibition.shared';

/** A sale's lines as saved on the sale (also what the receipt prints). */
type SaleLine = { itemId: number; id: number; unitId: number; unit: string; name: string; price: number; quantity: number; discount: number; total: number };

const SALE_INCLUDE = {
  client: { select: { id: true, firstName: true, lastName: true, phone: true } },
  employee: { select: { id: true, firstName: true, lastName: true } },
  exhibition: { select: { id: true, name: true, location: true, boothNumber: true } },
  exhibitionStore: { select: { id: true, name: true, exhibitionId: true } },
  payments: { orderBy: { id: 'asc' as const } },
} satisfies Prisma.ExhibitionSalesInclude;

type SaleRow = Prisma.ExhibitionSalesGetPayload<{ include: typeof SALE_INCLUDE }>;

/** People may undo their own sale for this long; administrators any time. */
const OWN_VOID_MINUTES = 30;

/** The exhibition till: what is on sale, selling, collecting balances and voids. */
@Injectable()
export class ExhibitionSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: ExhibitionStoreService,
  ) {}

  // ---------------------------------------------------------------- till

  /** Exhibitions this person can sell at right now. */
  async myTills(user: AuthenticatedUser) {
    const open = await this.prisma.exhibition.findMany({ where: { status: 'ACTIVE' }, orderBy: { startDate: 'desc' }, include: { ExhibitionStore: { orderBy: { id: 'asc' }, take: 1 } } });
    const data = open
      .filter((e) => !e.ExhibitionStore[0] || canWorkAt(user, e.ExhibitionStore[0]))
      .map((e) => ({ id: e.id, name: e.name, location: e.location, boothNumber: e.boothNumber, startDate: e.startDate, endDate: e.endDate }));
    return { status: 200, data, message: 'Open exhibitions' };
  }

  /** What the till shows: the exhibition store's stock at exhibition prices. */
  async catalog(exhibitionId: number, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    const store = await storeOf(this.prisma, e);
    assertCanWork(user, store, e.name);
    const rows = await this.prisma.exhibitionInventory.findMany({
      where: { storeId: store.id },
      include: { item: { select: { id: true, name: true, price: true, barcode: true, category: { select: { name: true } } } }, unit: { select: { id: true, name: true, abr: true } } },
      orderBy: { item: { name: 'asc' } },
    });
    return {
      status: 200,
      data: {
        exhibition: { id: e.id, name: e.name, location: e.location, boothNumber: e.boothNumber, status: e.status },
        store: { id: store.id, name: store.name },
        items: rows.map((r) => ({
          itemId: r.itemId,
          unitId: r.unitId,
          name: r.item.name,
          category: r.item.category?.name ?? null,
          barcode: r.item.barcode,
          unit: r.unit.abr || r.unit.name,
          price: r.sellingPrice === null ? num(r.item.price) : num(r.sellingPrice),
          qty: r.qty,
        })),
      },
      message: e.name,
    };
  }

  /**
   * Sell. Prices come from the exhibition store, never from the screen. Stock
   * leaves the store, the receipt number is taken, and the payments are saved,
   * all in one transaction.
   */
  async create(
    exhibitionId: number,
    body: { customerId?: unknown; lines?: unknown; payments?: unknown; notes?: unknown },
    user: AuthenticatedUser,
  ) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    if (e.status !== 'ACTIVE') throw new ConflictException(e.status === 'CLOSED' ? `${e.name} is closed, so nothing can be sold.` : `${e.name} isn't open yet. Open it to start selling.`);
    const store = await storeOf(this.prisma, e);
    assertCanWork(user, store, e.name);

    // Lines: item, unit, quantity and an optional discount (UGX off the line).
    if (!Array.isArray(body.lines) || !body.lines.length) throw invalid('lines', 'The cart is empty');
    const want = new Map<string, { itemId: number; unitId: number; qty: number; discount: number }>();
    (body.lines as Array<Record<string, unknown>>).slice(0, 100).forEach((l, i) => {
      const itemId = toId(l?.itemId, 'lines', `the item on line ${i + 1}`);
      const unitId = toId(l?.unitId, 'lines', `the unit on line ${i + 1}`);
      const qty = toNumber(l?.qty ?? l?.quantity, 'lines', `the quantity on line ${i + 1}`);
      const discount = l?.discount === undefined || l?.discount === null || l?.discount === '' ? 0 : toNumber(l.discount, 'lines', `the discount on line ${i + 1}`, true);
      const key = `${itemId}-${unitId}`;
      const prev = want.get(key);
      want.set(key, { itemId, unitId, qty: (prev?.qty ?? 0) + qty, discount: (prev?.discount ?? 0) + discount });
    });

    const stock = await this.prisma.exhibitionInventory.findMany({
      where: { storeId: store.id, OR: [...want.values()].map((w) => ({ itemId: w.itemId, unitId: w.unitId })) },
      include: { item: { select: { name: true, price: true } }, unit: { select: { name: true, abr: true } } },
    });
    const byKey = new Map(stock.map((s) => [`${s.itemId}-${s.unitId}`, s]));
    const lines: SaleLine[] = [...want.values()].map((w) => {
      const s = byKey.get(`${w.itemId}-${w.unitId}`);
      if (!s) throw invalid('lines', 'An item in the cart is not stocked at this exhibition. Refresh the till.');
      if (s.qty < w.qty) throw invalid('lines', `Only ${s.qty} ${s.unit.abr || s.unit.name} of ${s.item.name} left`);
      const price = s.sellingPrice === null ? num(s.item.price) : num(s.sellingPrice);
      const gross = money(price * w.qty);
      if (w.discount > gross) throw invalid('lines', `The discount on ${s.item.name} is more than the line`);
      return { itemId: w.itemId, id: w.itemId, unitId: w.unitId, unit: s.unit.abr || s.unit.name, name: s.item.name, price, quantity: w.qty, discount: money(w.discount), total: money(gross - w.discount) };
    });
    const total = money(lines.reduce((a, l) => a + l.total, 0));
    const discount = money(lines.reduce((a, l) => a + l.discount, 0));

    // Payments: method, amount, optional reference (mobile money / card transaction id).
    const payments = this.readPayments(body.payments, total);
    const paid = money(payments.reduce((a, p) => a + p.amount, 0));
    if (paid > total) throw invalid('payments', 'More was paid than the sale total. Enter the amount kept, not the cash handed over.');
    const balance = money(total - paid);

    const customerId = optionalId(body.customerId, 'customerId', 'the customer');
    if (customerId && !(await this.prisma.client.findUnique({ where: { id: customerId }, select: { id: true } }))) throw invalid('customerId', 'That customer no longer exists');
    if (balance > 0 && !customerId) throw invalid('customerId', 'Choose the customer: someone who pays later must be on record');
    const clientId = customerId ?? (await walkInClientId(this.prisma));

    const sale = await this.prisma.$transaction(async (tx) => {
      const receiptNumber = await nextReceiptNumber(tx, RECEIPT_SERIES.EXHIBITION);
      for (const l of lines) {
        const taken = await tx.exhibitionInventory.updateMany({ where: { storeId: store.id, itemId: l.itemId, unitId: l.unitId, qty: { gte: l.quantity } }, data: { qty: { decrement: l.quantity } } });
        if (!taken.count) throw invalid('lines', `${l.name} just ran out. Refresh the till.`);
        const left = await tx.exhibitionInventory.findUnique({ where: { storeId_itemId_unitId: { storeId: store.id, itemId: l.itemId, unitId: l.unitId } }, select: { qty: true } });
        await this.stores.log(tx, store.id, 'SALE', { itemId: l.itemId, unitId: l.unitId, qty: l.quantity }, left?.qty ?? 0, user.id, { reference: receiptNumber, source: `Sale ${receiptNumber}` });
      }
      return tx.exhibitionSales.create({
        data: {
          receiptNumber,
          exhibitionId: e.id,
          exhibitionStoreId: store.id,
          clientId,
          servedBy: user.id,
          items: lines as unknown as Prisma.InputJsonValue,
          total,
          discount,
          balance,
          status: paymentStatusFor(total, balance),
          // Kept in the old shape for the reports that read it.
          paymentMethods: payments.map((p) => ({ type: p.method, amount: p.amount, ...(p.reference ? { transactionId: p.reference } : {}) })),
          notes: cleanText(body.notes, 191),
          payments: { create: payments.map((p) => ({ method: p.method as PaymentMethodType, amount: p.amount, reference: p.reference, receivedById: user.id })) },
        },
        include: SALE_INCLUDE,
      });
    });
    return { status: 201, data: this.shape(sale), message: `Sale ${sale.receiptNumber} saved` };
  }

  private readPayments(raw: unknown, total: number) {
    const list = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>).slice(0, 5) : [];
    const out: Array<{ method: ExpoPaymentMethod; amount: number; reference: string | null }> = [];
    for (const p of list) {
      const method = EXPO_PAYMENT_METHODS.find((m) => m === p?.method);
      if (!method) throw invalid('payments', 'Choose how the customer paid');
      const amount = toNumber(p?.amount, 'payments', 'the amount paid', true);
      if (amount <= 0) continue;
      out.push({ method, amount: money(amount), reference: cleanText(p?.reference, 80) });
    }
    return out;
  }

  // ---------------------------------------------------------------- sales list

  async list(exhibitionId: number, q: { search?: string; status?: string; page?: string; voided?: string }) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    const store = await storeOf(this.prisma, e);
    const s = cleanText(q.search, 60);
    const page = Math.max(1, Number(q.page) || 1);
    const take = 30;
    const where: Prisma.ExhibitionSalesWhereInput = {
      OR: [{ exhibitionId }, { exhibitionStoreId: store.id }],
      ...(q.voided === 'true' ? { voided: true } : q.voided === 'all' ? {} : { voided: false }),
      ...(q.status === 'OWING' ? { balance: { gt: 0 } } : q.status === 'PAID' ? { balance: { lte: 0 } } : {}),
      ...(s
        ? {
            AND: [
              {
                OR: [
                  { receiptNumber: { contains: s.toUpperCase() } },
                  { client: { firstName: { contains: s } } },
                  { client: { lastName: { contains: s } } },
                  { client: { phone: { contains: s } } },
                ],
              },
            ],
          }
        : {}),
    };
    const [rows, total, sums] = await Promise.all([
      this.prisma.exhibitionSales.findMany({ where, include: SALE_INCLUDE, orderBy: { id: 'desc' }, skip: (page - 1) * take, take }),
      this.prisma.exhibitionSales.count({ where }),
      this.prisma.exhibitionSales.aggregate({ where: { ...where, voided: false }, _sum: { total: true, balance: true } }),
    ]);
    return {
      status: 200,
      data: {
        rows: rows.map((r) => this.shape(r)),
        total,
        page,
        pageSize: take,
        sums: { total: num(sums._sum.total), outstanding: num(sums._sum.balance), collected: money(num(sums._sum.total) - num(sums._sum.balance)) },
      },
      message: 'Exhibition sales',
    };
  }

  async one(saleId: number) {
    const sale = await this.prisma.exhibitionSales.findUnique({ where: { id: saleId }, include: SALE_INCLUDE });
    if (!sale) throw new NotFoundException('This sale no longer exists');
    return { status: 200, data: this.shape(sale), message: sale.receiptNumber ?? 'Sale' };
  }

  // ---------------------------------------------------------------- after the sale

  /** Money received later for a sale on credit or part paid. */
  async addPayment(saleId: number, body: { method?: unknown; amount?: unknown; reference?: unknown }, user: AuthenticatedUser) {
    const sale = await this.prisma.exhibitionSales.findUnique({ where: { id: saleId }, include: { exhibitionStore: true } });
    if (!sale) throw new NotFoundException('This sale no longer exists');
    if (sale.voided) throw new ConflictException('This sale was voided');
    const balance = num(sale.balance);
    if (balance <= 0) throw new ConflictException('This sale is already fully paid');
    const method = EXPO_PAYMENT_METHODS.find((m) => m === body.method);
    if (!method) throw invalid('method', 'Choose how the customer paid');
    const amount = money(toNumber(body.amount, 'amount', 'the amount received'));
    if (amount > balance) throw invalid('amount', `Only ${balance.toLocaleString('en-US')} is owed`);
    const reference = cleanText(body.reference, 80);
    const left = money(balance - amount);
    const previous = (Array.isArray(sale.paymentMethods) ? sale.paymentMethods : []) as unknown as Prisma.InputJsonValue[];
    const updated = await this.prisma.exhibitionSales.update({
      where: { id: saleId },
      data: {
        balance: left,
        status: paymentStatusFor(sale.total, left),
        paymentMethods: [...previous, { type: method, amount, ...(reference ? { transactionId: reference } : {}), later: true }],
        payments: { create: { method, amount, reference, receivedById: user.id } },
      },
      include: SALE_INCLUDE,
    });
    return { status: 200, data: this.shape(updated), message: left > 0 ? `Payment saved. ${left.toLocaleString('en-US')} still owed.` : 'Payment saved. The sale is fully paid.' };
  }

  /** Undo a sale: its stock goes back to the store and it stops counting. The receipt number stays used. */
  async voidSale(saleId: number, body: { reason?: unknown }, user: AuthenticatedUser) {
    const sale = await this.prisma.exhibitionSales.findUnique({ where: { id: saleId }, include: { exhibitionStore: true } });
    if (!sale) throw new NotFoundException('This sale no longer exists');
    if (sale.voided) throw new ConflictException('This sale was already voided');
    const own = sale.servedBy === user.id && Date.now() - sale.createdAt.getTime() < OWN_VOID_MINUTES * 60_000;
    if (!isFullAccess(user) && !own) throw new ForbiddenException(`Only an administrator can void this sale (you can void your own sales for ${OWN_VOID_MINUTES} minutes)`);
    const reason = requireText(body.reason, 'reason', 'why the sale is being voided', 300);
    const lines = ((Array.isArray(sale.items) ? sale.items : []) as unknown as Array<Record<string, unknown>>)
      .map((l) => ({ itemId: Number(l.itemId ?? l.id), unitId: Number(l.unitId) || 0, qty: num(l.quantity) }))
      .filter((l) => l.itemId > 0 && l.qty > 0);
    const ref = sale.receiptNumber ?? `sale #${sale.id}`;

    const updated = await this.prisma.$transaction(async (tx) => {
      for (const l of lines) {
        // Sales made before units were saved on each line: use the unit the store holds the item in.
        if (!l.unitId) {
          const held = await tx.exhibitionInventory.findFirst({ where: { storeId: sale.exhibitionStoreId, itemId: l.itemId }, select: { unitId: true } });
          if (!held) continue;
          l.unitId = held.unitId;
        }
        const inv = await tx.exhibitionInventory.upsert({
          where: { storeId_itemId_unitId: { storeId: sale.exhibitionStoreId, itemId: l.itemId, unitId: l.unitId } },
          create: { storeId: sale.exhibitionStoreId, itemId: l.itemId, unitId: l.unitId, qty: l.qty, category: 'RESTOCK' },
          update: { qty: { increment: l.qty } },
        });
        await this.stores.log(tx, sale.exhibitionStoreId, 'VOID', l, inv.qty, user.id, { reference: sale.receiptNumber ?? undefined, source: `Voided ${ref}`, description: reason });
      }
      return tx.exhibitionSales.update({
        where: { id: saleId },
        data: { voided: true, voidReason: reason, voidedAt: new Date(), voidedById: user.id },
        include: SALE_INCLUDE,
      });
    });
    return { status: 200, data: this.shape(updated), message: `Sale ${ref} voided and its stock put back. Refund the customer if they paid.` };
  }

  // ---------------------------------------------------------------- shape

  private shape(s: SaleRow) {
    const lines = (Array.isArray(s.items) ? s.items : []) as unknown as Array<Record<string, unknown>>;
    const walkIn = s.client?.firstName === 'Walk-in' && s.client?.lastName === 'Customer';
    // Older sales have no payment rows: show what was saved on the sale.
    const payments = s.payments.length
      ? s.payments.map((p) => ({ id: p.id, method: p.method, label: METHOD_LABEL[p.method] ?? p.method, amount: num(p.amount), reference: p.reference, createdAt: p.createdAt }))
      : ((Array.isArray(s.paymentMethods) ? s.paymentMethods : []) as unknown as Array<Record<string, unknown>>).map((p, i) => ({
          id: -(i + 1),
          method: String(p.type ?? 'CASH'),
          label: METHOD_LABEL[String(p.type)] ?? String(p.type ?? 'Cash'),
          amount: num(p.amount),
          reference: (p.transactionId as string | undefined) ?? null,
          createdAt: s.createdAt,
        }));
    return {
      id: s.id,
      receiptNumber: s.receiptNumber,
      createdAt: s.createdAt,
      exhibition: s.exhibition,
      store: s.exhibitionStore ? { id: s.exhibitionStore.id, name: s.exhibitionStore.name } : null,
      customer: s.client ? { id: s.client.id, name: walkIn ? 'Walk-in customer' : personName(s.client), phone: s.client.phone, walkIn } : null,
      servedBy: s.employee ? { id: s.employee.id, name: personName(s.employee) } : null,
      lines: lines.map((l) => ({
        itemId: Number(l.itemId ?? l.id),
        unitId: Number(l.unitId),
        name: String(l.name ?? 'Item'),
        unit: (l.unit as string | undefined) ?? null,
        price: num(l.price),
        quantity: num(l.quantity),
        discount: num(l.discount),
        total: num(l.total ?? num(l.price) * num(l.quantity) - num(l.discount)),
      })),
      total: num(s.total),
      discount: num(s.discount),
      paid: money(num(s.total) - num(s.balance)),
      balance: num(s.balance),
      status: s.status,
      payments,
      notes: s.notes,
      voided: s.voided,
      voidReason: s.voidReason,
      voidedAt: s.voidedAt,
    };
  }
}
