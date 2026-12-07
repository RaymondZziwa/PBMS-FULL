import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { Exhibition, ExhibitionStatus, Prisma } from '@prisma/client';
import { isFullAccess, type AuthenticatedUser } from 'src/auth/permissions';
import { cleanText, invalid, optionalId, requireText, toNumber } from 'src/inventory/inventory.helpers';
import { PrismaService } from 'src/prisma/prisma.service';
import { ExhibitionStoreService } from './exhibitionStore.service';
import {
  canWorkAt,
  EXPENSE_CATEGORIES,
  expenseCategoryLabel,
  kampalaDay,
  loadExhibition,
  METHOD_LABEL,
  money,
  num,
  personName,
  readDate,
  staffIds,
  storeOf,
} from './exhibition.shared';

type ExhibitionBody = {
  name?: unknown;
  location?: unknown;
  description?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  organizer?: unknown;
  boothNumber?: unknown;
  budget?: unknown;
  salesTarget?: unknown;
  notes?: unknown;
  staff?: unknown;
  sourceStoreId?: unknown;
  openNow?: unknown;
};

const optionalMoney = (v: unknown, field: string, label: string) => (v === undefined || v === null || v === '' ? null : toNumber(v, field, label, true));

/** Exhibitions: set-up, open/close, and the numbers for each one. */
@Injectable()
export class ExhibitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: ExhibitionStoreService,
  ) {}

  // ---------------------------------------------------------------- list

  /** All exhibitions with their headline numbers, newest first. */
  async list(q: { status?: string; search?: string }) {
    const status = Object.values(ExhibitionStatus).includes(q.status as ExhibitionStatus) ? (q.status as ExhibitionStatus) : undefined;
    const s = cleanText(q.search, 80);
    const rows = await this.prisma.exhibition.findMany({
      where: { ...(status ? { status } : {}), ...(s ? { OR: [{ name: { contains: s } }, { location: { contains: s } }, { organizer: { contains: s } }] } : {}) },
      orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
      take: 300,
    });
    const ids = rows.map((r) => r.id);
    const [sales, expenses, counts, stock] = await Promise.all([
      this.prisma.exhibitionSales.groupBy({ by: ['exhibitionId'], where: { exhibitionId: { in: ids }, voided: false }, _sum: { total: true, balance: true }, _count: { _all: true } }),
      this.prisma.exhibitionExpenses.groupBy({ by: ['exhibitionId'], where: { exhibitionId: { in: ids } }, _sum: { amount: true } }),
      this.prisma.exhibition.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.exhibitionInventory.findMany({ where: { store: { exhibitionId: { in: ids } }, qty: { gt: 0 } }, select: { qty: true, sellingPrice: true, item: { select: { price: true } }, store: { select: { exhibitionId: true } } } }),
    ]);
    const saleBy = new Map(sales.map((x) => [x.exhibitionId, x]));
    const spendBy = new Map(expenses.map((x) => [x.exhibitionId, num(x._sum.amount)]));
    const stockBy = new Map<number, { lines: number; value: number }>();
    for (const r of stock) {
      const cur = stockBy.get(r.store.exhibitionId) ?? { lines: 0, value: 0 };
      cur.lines += 1;
      cur.value += r.qty * num(r.sellingPrice ?? r.item.price);
      stockBy.set(r.store.exhibitionId, cur);
    }
    const data = rows.map((e) => {
      const sale = saleBy.get(e.id);
      const revenue = num(sale?._sum.total);
      const outstanding = num(sale?._sum.balance);
      const spent = spendBy.get(e.id) ?? 0;
      return {
        ...this.shape(e),
        stats: {
          sales: sale?._count._all ?? 0,
          revenue,
          collected: money(revenue - outstanding),
          outstanding,
          expenses: money(spent),
          profit: money(revenue - spent),
          stockLines: stockBy.get(e.id)?.lines ?? 0,
          stockValue: money(stockBy.get(e.id)?.value ?? 0),
        },
      };
    });
    const totals = data.reduce((a, r) => ({ revenue: a.revenue + r.stats.revenue, expenses: a.expenses + r.stats.expenses, outstanding: a.outstanding + r.stats.outstanding }), { revenue: 0, expenses: 0, outstanding: 0 });
    return {
      status: 200,
      data: {
        rows: data,
        counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
        totals: { revenue: money(totals.revenue), expenses: money(totals.expenses), outstanding: money(totals.outstanding), profit: money(totals.revenue - totals.expenses) },
      },
      message: 'Exhibitions',
    };
  }

  /** Plain list for report filters (kept for the reports screens). */
  async legacyList() {
    const rows = await this.prisma.exhibition.findMany({ orderBy: { createdAt: 'desc' } });
    return { status: 200, data: rows.map((e) => this.shape(e)), message: 'Exhibitions fetched successfully' };
  }

  private shape(e: Exhibition) {
    return { ...e, budget: e.budget === null ? null : num(e.budget), salesTarget: e.salesTarget === null ? null : num(e.salesTarget) };
  }

  // ---------------------------------------------------------------- create / edit / delete

  private async read(body: ExhibitionBody, existing?: { startDate: Date; endDate: Date }) {
    const data: Prisma.ExhibitionUncheckedUpdateInput = {};
    if (!existing || body.name !== undefined) data.name = requireText(body.name, 'name', 'the exhibition name', 191);
    if (!existing || body.location !== undefined) data.location = requireText(body.location, 'location', 'where it takes place', 191);
    if (body.description !== undefined) data.description = cleanText(body.description, 191);
    if (body.organizer !== undefined) data.organizer = cleanText(body.organizer, 160);
    if (body.boothNumber !== undefined) data.boothNumber = cleanText(body.boothNumber, 60);
    if (body.notes !== undefined) data.notes = cleanText(body.notes, 5000);
    if (body.budget !== undefined) data.budget = optionalMoney(body.budget, 'budget', 'the budget');
    if (body.salesTarget !== undefined) data.salesTarget = optionalMoney(body.salesTarget, 'salesTarget', 'the sales target');
    const start = !existing || body.startDate !== undefined ? readDate(body.startDate, 'startDate', 'start date') : existing.startDate;
    const end = !existing || body.endDate !== undefined ? readDate(body.endDate, 'endDate', 'end date', true) : existing.endDate;
    if (end < start) throw invalid('endDate', 'The end date must be on or after the start date');
    data.startDate = start;
    data.endDate = end;
    return data;
  }

  private async readStaff(raw: unknown): Promise<number[] | undefined> {
    if (raw === undefined) return undefined;
    const ids = staffIds(raw as Prisma.JsonValue);
    if (!ids.length) return [];
    const found = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return found.map((f) => f.id);
  }

  async create(body: ExhibitionBody, user: AuthenticatedUser) {
    const data = (await this.read(body)) as unknown as Prisma.ExhibitionUncheckedCreateInput;
    const staff = await this.readStaff(body.staff);
    const sourceStoreId = optionalId(body.sourceStoreId, 'sourceStoreId', 'the main store');
    if (sourceStoreId && !(await this.prisma.store.findUnique({ where: { id: sourceStoreId }, select: { id: true } }))) throw invalid('sourceStoreId', 'That store no longer exists');
    const openNow = body.openNow === true || body.openNow === 'true';
    const created = await this.prisma.$transaction(async (tx) => {
      const e = await tx.exhibition.create({ data: { ...data, createdById: user.id, status: openNow ? 'ACTIVE' : 'PLANNED', openedAt: openNow ? new Date() : null } });
      await tx.exhibitionStore.create({ data: { name: `${e.name} Store`.slice(0, 191), exhibitionId: e.id, authorizedPersonnel: staff ?? [], sourceStoreId } });
      return e;
    });
    return { status: 201, data: this.shape(created), message: `${created.name} created${openNow ? ' and open for sales' : ''}` };
  }

  async update(id: number, body: ExhibitionBody, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, id);
    const data = await this.read(body, e);
    const updated = await this.prisma.exhibition.update({ where: { id }, data });
    if (body.staff !== undefined || body.sourceStoreId !== undefined) await this.stores.updateSettings(id, { staff: body.staff, sourceStoreId: body.sourceStoreId }, user, true);
    return { status: 200, data: this.shape(updated), message: `${updated.name} saved` };
  }

  /** Only an exhibition with no sales and no stock left can be deleted; others are closed instead. */
  async remove(id: number) {
    const e = await loadExhibition(this.prisma, id);
    const [sales, stock] = await Promise.all([
      this.prisma.exhibitionSales.count({ where: { OR: [{ exhibitionId: id }, { exhibitionStore: { exhibitionId: id } }] } }),
      this.prisma.exhibitionInventory.count({ where: { store: { exhibitionId: id }, qty: { gt: 0 } } }),
    ]);
    if (sales) throw new ConflictException(`${e.name} has ${sales} sale${sales === 1 ? '' : 's'}, so it can't be deleted. Close it instead.`);
    if (stock) throw new ConflictException(`${e.name} still has stock. Return it to a main store first.`);
    await this.prisma.exhibition.delete({ where: { id } });
    return { status: 200, data: { id }, message: `${e.name} deleted` };
  }

  // ---------------------------------------------------------------- open / close

  async open(id: number, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, id);
    if (e.status === 'ACTIVE') return { status: 200, data: this.shape(e), message: `${e.name} is already open` };
    if (e.status === 'CLOSED' && !isFullAccess(user)) throw new ForbiddenException('Only an administrator can reopen a closed exhibition');
    const updated = await this.prisma.exhibition.update({ where: { id }, data: { status: 'ACTIVE', openedAt: e.openedAt ?? new Date(), closedAt: null, closedById: null } });
    return { status: 200, data: this.shape(updated), message: `${e.name} is open. The exhibition POS can sell now.` };
  }

  /**
   * Close: the POS stops selling. Leftover stock goes back to a main store
   * (returnStock + toStoreId), or stays when keepStock is set.
   */
  async close(id: number, body: { returnStock?: unknown; toStoreId?: unknown; keepStock?: unknown; note?: unknown }, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, id);
    if (e.status === 'CLOSED') return { status: 200, data: this.shape(e), message: `${e.name} is already closed` };
    const left = await this.prisma.exhibitionInventory.count({ where: { store: { exhibitionId: id }, qty: { gt: 0 } } });
    const returning = body.returnStock === true || body.returnStock === 'true';
    let returned = 0;
    if (left && returning) {
      const r = await this.stores.returnStock(id, { toStoreId: body.toStoreId, all: true, note: body.note ?? 'Exhibition closed' }, user);
      returned = r.data.lines;
    } else if (left && !(body.keepStock === true || body.keepStock === 'true')) {
      throw new ConflictException(`${e.name} still has ${left} item${left === 1 ? '' : 's'} in stock. Return them to a main store, or choose to keep them there.`);
    }
    const updated = await this.prisma.exhibition.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date(), closedById: user.id, closingNote: cleanText(body.note, 500) } });
    return { status: 200, data: this.shape(updated), message: `${e.name} closed${returned ? `; ${returned} item${returned === 1 ? '' : 's'} returned to the main store` : ''}` };
  }

  // ---------------------------------------------------------------- one exhibition

  /** Everything the exhibition's overview page shows. */
  async dashboard(id: number, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, id);
    const store = await storeOf(this.prisma, e);
    const saleWhere: Prisma.ExhibitionSalesWhereInput = { OR: [{ exhibitionId: id }, { exhibitionStoreId: store.id }] };
    const [sales, voided, expenses, payments, stock, staff, creator, sourceStore] = await Promise.all([
      this.prisma.exhibitionSales.findMany({
        where: { ...saleWhere, voided: false },
        select: { id: true, total: true, balance: true, discount: true, items: true, paymentMethods: true, servedBy: true, createdAt: true, employee: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.exhibitionSales.count({ where: { ...saleWhere, voided: true } }),
      this.prisma.exhibitionExpenses.findMany({ where: { exhibitionId: id }, select: { amount: true, category: true, dateIncurred: true } }),
      this.prisma.exhibitionSalePayment.findMany({ where: { sale: { ...saleWhere, voided: false } }, select: { saleId: true, amount: true, method: true } }),
      this.prisma.exhibitionInventory.findMany({ where: { storeId: store.id }, select: { qty: true, sellingPrice: true, item: { select: { price: true } } } }),
      staffIds(store.authorizedPersonnel).length
        ? this.prisma.employee.findMany({ where: { id: { in: staffIds(store.authorizedPersonnel) } }, select: { id: true, firstName: true, lastName: true } })
        : Promise.resolve([] as Array<{ id: number; firstName: string; lastName: string }>),
      e.createdById ? this.prisma.employee.findUnique({ where: { id: e.createdById }, select: { firstName: true, lastName: true } }) : Promise.resolve(null),
      store.sourceStoreId ? this.prisma.store.findUnique({ where: { id: store.sourceStoreId }, select: { id: true, name: true } }) : Promise.resolve(null),
    ]);

    const revenue = money(sales.reduce((a, s) => a + num(s.total), 0));
    const outstanding = money(sales.reduce((a, s) => a + num(s.balance), 0));
    const discounts = money(sales.reduce((a, s) => a + num(s.discount), 0));
    const spent = money(expenses.reduce((a, x) => a + num(x.amount), 0));

    // Sales per day (Kampala time), with expenses on the same days.
    const days = new Map<string, { day: string; revenue: number; sales: number; expenses: number }>();
    const dayRow = (d: string) => days.get(d) ?? days.set(d, { day: d, revenue: 0, sales: 0, expenses: 0 }).get(d)!;
    for (const s of sales) {
      const r = dayRow(kampalaDay(s.createdAt));
      r.revenue += num(s.total);
      r.sales += 1;
    }
    for (const x of expenses) dayRow(kampalaDay(x.dateIncurred)).expenses += num(x.amount);

    // Best sellers, from the lines saved on each sale.
    const items = new Map<string, { name: string; qty: number; amount: number }>();
    for (const s of sales) {
      for (const l of (Array.isArray(s.items) ? s.items : []) as unknown as Array<Record<string, unknown>>) {
        const key = String(l.itemId ?? l.id ?? l.name);
        const cur = items.get(key) ?? { name: String(l.name ?? 'Item'), qty: 0, amount: 0 };
        cur.qty += num(l.quantity ?? l.qty);
        cur.amount += num(l.total ?? num(l.price) * num(l.quantity));
        items.set(key, cur);
      }
    }

    // How people paid. Older sales have no payment rows: use what was saved on the sale.
    const methods = new Map<string, number>();
    const withRows = new Set(payments.map((p) => p.saleId));
    for (const p of payments) methods.set(p.method, (methods.get(p.method) ?? 0) + num(p.amount));
    for (const s of sales) {
      if (withRows.has(s.id)) continue;
      for (const m of (Array.isArray(s.paymentMethods) ? s.paymentMethods : []) as unknown as Array<Record<string, unknown>>) {
        const t = String(m.type ?? m.method ?? 'CASH');
        methods.set(t, (methods.get(t) ?? 0) + num(m.amount));
      }
    }

    // Sales per person at the till.
    const people = new Map<number, { name: string; sales: number; revenue: number }>();
    for (const s of sales) {
      const cur = people.get(s.servedBy) ?? { name: personName(s.employee) || 'Staff', sales: 0, revenue: 0 };
      cur.sales += 1;
      cur.revenue += num(s.total);
      people.set(s.servedBy, cur);
    }

    const byCategory = new Map<string, number>();
    for (const x of expenses) byCategory.set(x.category, (byCategory.get(x.category) ?? 0) + num(x.amount));

    const onHand = stock.filter((r) => r.qty > 0);
    const budget = e.budget === null ? null : num(e.budget);
    const target = e.salesTarget === null ? null : num(e.salesTarget);

    return {
      status: 200,
      data: {
        exhibition: { ...this.shape(e), createdBy: personName(creator) || null },
        store: {
          id: store.id,
          name: store.name,
          sourceStore,
          staff: staff.map((p) => ({ id: p.id, name: personName(p) })),
          canWork: canWorkAt(user, store),
        },
        totals: {
          sales: sales.length,
          voided,
          revenue,
          collected: money(revenue - outstanding),
          outstanding,
          discounts,
          expenses: spent,
          profit: money(revenue - spent),
          cashPosition: money(revenue - outstanding - spent),
          averageSale: sales.length ? money(revenue / sales.length) : 0,
          budget,
          budgetUsed: budget ? Math.round((spent / budget) * 1000) / 10 : null,
          salesTarget: target,
          targetReached: target ? Math.round((revenue / target) * 1000) / 10 : null,
        },
        stock: {
          lines: onHand.length,
          value: money(onHand.reduce((a, r) => a + r.qty * num(r.sellingPrice ?? r.item.price), 0)),
          low: onHand.filter((r) => r.qty <= 5).length,
          out: stock.filter((r) => r.qty <= 0).length,
        },
        daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({ ...d, revenue: money(d.revenue), expenses: money(d.expenses) })),
        topItems: [...items.values()].sort((a, b) => b.amount - a.amount).slice(0, 8).map((i) => ({ ...i, amount: money(i.amount) })),
        paymentMix: [...methods].map(([method, amount]) => ({ method, label: METHOD_LABEL[method] ?? method, amount: money(amount) })).sort((a, b) => b.amount - a.amount),
        team: [...people.values()].sort((a, b) => b.revenue - a.revenue).map((p) => ({ ...p, revenue: money(p.revenue) })),
        expenseCategories: [...byCategory].map(([category, amount]) => ({ category, label: expenseCategoryLabel(category), amount: money(amount) })).sort((a, b) => b.amount - a.amount),
      },
      message: e.name,
    };
  }

  expenseCategories() {
    return { status: 200, data: EXPENSE_CATEGORIES, message: 'Expense categories' };
  }
}
