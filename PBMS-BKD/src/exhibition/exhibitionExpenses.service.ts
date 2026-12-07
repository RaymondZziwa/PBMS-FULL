import { Injectable, NotFoundException } from '@nestjs/common';
import { ExpenseCategory, Prisma } from '@prisma/client';
import { type AuthenticatedUser } from 'src/auth/permissions';
import { cleanText, invalid, requireText, toNumber } from 'src/inventory/inventory.helpers';
import { PrismaService } from 'src/prisma/prisma.service';
import { assertNotClosed, EXPENSE_PAYMENT_METHODS, expenseCategoryLabel, loadExhibition, money, num, personName, readDate } from './exhibition.shared';

type ExpenseBody = {
  category?: unknown;
  title?: unknown;
  description?: unknown;
  amount?: unknown;
  dateIncurred?: unknown;
  paidTo?: unknown;
  paymentMethod?: unknown;
  reference?: unknown;
};

/** What each exhibition cost: stand fees, transport, allowances, printing... */
@Injectable()
export class ExhibitionExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  private read(body: ExpenseBody, partial: boolean) {
    const data: Prisma.ExhibitionExpensesUncheckedUpdateInput = {};
    if (!partial || body.category !== undefined) {
      const category = Object.values(ExpenseCategory).find((c) => c === body.category);
      if (!category) throw invalid('category', 'Choose a category');
      data.category = category;
    }
    if (!partial || body.title !== undefined) data.title = requireText(body.title, 'title', 'what the money was for', 191);
    if (!partial || body.amount !== undefined) data.amount = money(toNumber(body.amount, 'amount', 'the amount'));
    if (!partial || body.dateIncurred !== undefined) data.dateIncurred = readDate(body.dateIncurred, 'dateIncurred', 'date', false);
    if (body.description !== undefined) data.description = cleanText(body.description, 191);
    if (body.paidTo !== undefined) data.paidTo = cleanText(body.paidTo, 160);
    if (body.reference !== undefined) data.reference = cleanText(body.reference, 80);
    if (body.paymentMethod !== undefined) {
      if (body.paymentMethod === null || body.paymentMethod === '') data.paymentMethod = null;
      else {
        const m = EXPENSE_PAYMENT_METHODS.find((x) => x === body.paymentMethod);
        if (!m) throw invalid('paymentMethod', 'Choose how it was paid');
        data.paymentMethod = m;
      }
    }
    return data;
  }

  async list(exhibitionId: number, q: { category?: string; search?: string }) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    const s = cleanText(q.search, 60);
    const category = Object.values(ExpenseCategory).find((c) => c === q.category);
    const where: Prisma.ExhibitionExpensesWhereInput = {
      exhibitionId,
      ...(category ? { category } : {}),
      ...(s ? { OR: [{ title: { contains: s } }, { paidTo: { contains: s } }, { reference: { contains: s } }] } : {}),
    };
    const [rows, all] = await Promise.all([
      this.prisma.exhibitionExpenses.findMany({ where, orderBy: [{ dateIncurred: 'desc' }, { id: 'desc' }] }),
      this.prisma.exhibitionExpenses.groupBy({ by: ['category'], where: { exhibitionId }, _sum: { amount: true }, _count: { _all: true } }),
    ]);
    const people = await this.prisma.employee.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.recordedBy).filter((x): x is number => !!x))] } },
      select: { id: true, firstName: true, lastName: true },
    });
    const who = new Map(people.map((p) => [p.id, personName(p)]));
    const total = money(all.reduce((a, c) => a + num(c._sum.amount), 0));
    const budget = e.budget === null ? null : num(e.budget);
    return {
      status: 200,
      data: {
        rows: rows.map((r) => ({ ...r, categoryLabel: expenseCategoryLabel(r.category), recordedByName: r.recordedBy ? (who.get(r.recordedBy) ?? null) : null })),
        byCategory: all.map((c) => ({ category: c.category, label: expenseCategoryLabel(c.category), amount: money(num(c._sum.amount)), count: c._count._all })).sort((a, b) => b.amount - a.amount),
        total,
        budget,
        remaining: budget === null ? null : money(budget - total),
      },
      message: 'Exhibition expenses',
    };
  }

  async create(exhibitionId: number, body: ExpenseBody, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    assertNotClosed(e, user, 'add expenses');
    const data = this.read(body, false) as unknown as Prisma.ExhibitionExpensesUncheckedCreateInput;
    const row = await this.prisma.exhibitionExpenses.create({ data: { ...data, exhibitionId, recordedBy: user.id } });
    return { status: 201, data: row, message: `Expense "${row.title}" saved` };
  }

  private async load(expenseId: number) {
    const x = await this.prisma.exhibitionExpenses.findUnique({ where: { id: expenseId }, include: { exhibition: true } });
    if (!x) throw new NotFoundException('This expense no longer exists. Refresh the page.');
    return x;
  }

  async update(expenseId: number, body: ExpenseBody, user: AuthenticatedUser) {
    const x = await this.load(expenseId);
    assertNotClosed(x.exhibition, user, 'change its expenses');
    const row = await this.prisma.exhibitionExpenses.update({ where: { id: expenseId }, data: this.read(body, true) });
    return { status: 200, data: row, message: 'Expense saved' };
  }

  async remove(expenseId: number, user: AuthenticatedUser) {
    const x = await this.load(expenseId);
    assertNotClosed(x.exhibition, user, 'delete its expenses');
    await this.prisma.exhibitionExpenses.delete({ where: { id: expenseId } });
    return { status: 200, data: { id: expenseId }, message: `Expense "${x.title}" deleted` };
  }
}
