import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExpenseCategory, Prisma } from '@prisma/client';
import { isFullAccess, type AuthenticatedUser } from 'src/auth/permissions';
import { invalid, toId, toNumber } from 'src/inventory/inventory.helpers';
import type { PrismaService } from 'src/prisma/prisma.service';

export type Db = PrismaService | Prisma.TransactionClient;

/** Money to 2 decimal places. */
export const money = (n: number) => Math.round(n * 100) / 100;
export const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** What each stock movement is called on screen. */
export const MOVEMENTS = {
  TRANSFER_IN: 'Received from main store',
  RETURN: 'Returned to main store',
  SALE: 'Sold',
  VOID: 'Sale voided (stock back)',
  COUNT: 'Stock count',
  WRITE_OFF: 'Damaged / lost',
  RESTOCK: 'Added',
} as const;
export type Movement = keyof typeof MOVEMENTS;

/** Payment methods the exhibition till takes. */
export const EXPO_PAYMENT_METHODS = ['CASH', 'MTN_MOMO', 'AIRTEL_MOMO', 'CARD'] as const;
export type ExpoPaymentMethod = (typeof EXPO_PAYMENT_METHODS)[number];
export const METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  MTN_MOMO: 'MTN Mobile Money',
  AIRTEL_MOMO: 'Airtel Money',
  CARD: 'Card',
  PROF_MOMO: 'Prof Momo',
  PATIENT_ACCOUNT: 'Patient account',
};

export const EXPENSE_PAYMENT_METHODS = ['CASH', 'MOBILE_MONEY', 'BANK', 'CARD', 'OTHER'] as const;

export const expenseCategoryLabel = (c: string) => c.charAt(0) + c.slice(1).toLowerCase().replace(/_/g, ' ');
export const EXPENSE_CATEGORIES = Object.values(ExpenseCategory).map((value) => ({ value, label: expenseCategoryLabel(value) }));

/** Employee ids from a store's staff list (stored as JSON). */
export const staffIds = (json: Prisma.JsonValue | null | undefined): number[] =>
  Array.isArray(json) ? [...new Set(json.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))] : [];

/**
 * May this person sell and move stock at the exhibition? Administrators always
 * may; when the store has a staff list, only the people on it; with no list,
 * anyone who has the exhibitions module.
 */
export const canWorkAt = (user: AuthenticatedUser, store: { authorizedPersonnel: Prisma.JsonValue | null }) => {
  if (isFullAccess(user)) return true;
  const ids = staffIds(store.authorizedPersonnel);
  return ids.length === 0 || ids.includes(Number(user.id));
};

export const assertCanWork = (user: AuthenticatedUser, store: { authorizedPersonnel: Prisma.JsonValue | null }, exhibitionName: string) => {
  if (!canWorkAt(user, store)) throw new ForbiddenException(`You're not on the team for ${exhibitionName}. Ask an administrator to add you to its staff list.`);
};

export const loadExhibition = async (db: Db, id: number) => {
  const e = await db.exhibition.findUnique({ where: { id } });
  if (!e) throw new NotFoundException('This exhibition no longer exists. Refresh the page.');
  return e;
};

/**
 * The exhibition's own store. Every exhibition has one (made with it); older
 * exhibitions that somehow lost theirs get a new one.
 */
export const storeOf = async (db: Db, exhibition: { id: number; name: string }) => {
  const found = await db.exhibitionStore.findFirst({ where: { exhibitionId: exhibition.id }, orderBy: { id: 'asc' } });
  if (found) return found;
  return db.exhibitionStore.create({ data: { name: `${exhibition.name} Store`.slice(0, 191), exhibitionId: exhibition.id } });
};

export const assertNotClosed = (e: { status: string; name: string }, user: AuthenticatedUser, what = 'change it') => {
  if (e.status === 'CLOSED' && !isFullAccess(user)) throw new ConflictException(`${e.name} is closed. Reopen it to ${what}.`);
};

export type StockLine = { itemId: number; unitId: number; qty: number };

/**
 * Lines from a request: [{ itemId, unitId, qty }]. Repeats of the same item and
 * unit are added together. `allowZero` for stock counts.
 */
export const readLines = (raw: unknown, { allowZero = false, max = 200 } = {}): StockLine[] => {
  if (!Array.isArray(raw) || raw.length === 0) throw invalid('lines', 'Add at least one item');
  const merged = new Map<string, StockLine>();
  raw.slice(0, max).forEach((l: { itemId?: unknown; unitId?: unknown; qty?: unknown }, i) => {
    const itemId = toId(l?.itemId, 'lines', `the item on line ${i + 1}`);
    const unitId = toId(l?.unitId, 'lines', `the unit on line ${i + 1}`);
    const qty = toNumber(l?.qty, 'lines', `the quantity on line ${i + 1}`, allowZero);
    const key = `${itemId}-${unitId}`;
    const prev = merged.get(key);
    merged.set(key, { itemId, unitId, qty: allowZero ? qty : (prev?.qty ?? 0) + qty });
  });
  return [...merged.values()];
};

/** Names for error messages: item 12 → "Panadol". */
export const namesFor = async (db: Db, lines: Array<{ itemId: number; unitId: number }>) => {
  const [items, units] = await Promise.all([
    db.item.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.itemId))] } }, select: { id: true, name: true, price: true } }),
    db.unit.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.unitId))] } }, select: { id: true, name: true, abr: true } }),
  ]);
  const item = new Map(items.map((i) => [i.id, i]));
  const unit = new Map(units.map((u) => [u.id, u]));
  const missing = lines.find((l) => !item.has(l.itemId) || !unit.has(l.unitId));
  if (missing) throw invalid('lines', 'An item or unit on the list no longer exists. Refresh and try again.');
  return {
    item: (id: number) => item.get(id)!,
    unit: (id: number) => unit.get(id)!,
    unitLabel: (id: number) => unit.get(id)?.abr || unit.get(id)?.name || '',
  };
};

/** Start of a day given as "2026-12-07" (Kampala), or any ISO date. */
export const readDate = (v: unknown, field: string, label: string, endOfDay = false): Date => {
  const s = String(v ?? '').trim();
  if (!s) throw invalid(field, `Choose the ${label}`);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T${endOfDay ? '23:59:59' : '00:00:00'}+03:00`) : new Date(s);
  if (Number.isNaN(d.getTime())) throw invalid(field, `Choose a valid ${label}`);
  return d;
};

/** "2026-12-07" in Kampala. */
export const kampalaDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(d);

export const personName = (p?: { firstName?: string | null; lastName?: string | null } | null) => (p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : '');

/** The shared "Walk-in Customer" client, for sales to people who don't give a name. */
export const walkInClientId = async (db: Db) => {
  const found = await db.client.findFirst({ where: { firstName: 'Walk-in', lastName: 'Customer' }, select: { id: true } });
  if (found) return found.id;
  const made = await db.client.create({ data: { firstName: 'Walk-in', lastName: 'Customer' }, select: { id: true } });
  return made.id;
};
