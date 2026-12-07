import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hasPermission, isFullAccess, PERMISSIONS, type AuthenticatedUser } from 'src/auth/permissions';
import { assertStoreAccess, cleanText, invalid, optionalId, requireText, toId } from 'src/inventory/inventory.helpers';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  assertCanWork,
  assertNotClosed,
  canWorkAt,
  loadExhibition,
  money,
  MOVEMENTS,
  namesFor,
  num,
  personName,
  readLines,
  staffIds,
  storeOf,
  type Movement,
} from './exhibition.shared';

/**
 * The exhibition's own store. Stock comes in from a main store (and leaves it
 * there), is sold at the stand, counted, written off if damaged, and what is left
 * goes back to a main store. Every change is logged with the stock left after it.
 */
@Injectable()
export class ExhibitionStoreService {
  constructor(private readonly prisma: PrismaService) {}

  /** The store, its stock with prices, and where each item's stock came from and went. */
  async get(exhibitionId: number, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    const store = await storeOf(this.prisma, e);
    const [rows, flows, staff, source] = await Promise.all([
      this.prisma.exhibitionInventory.findMany({
        where: { storeId: store.id },
        include: { item: { select: { id: true, name: true, price: true, barcode: true, category: { select: { id: true, name: true } } } }, unit: { select: { id: true, name: true, abr: true } } },
        orderBy: { item: { name: 'asc' } },
      }),
      this.prisma.exhibitionInventoryRecord.groupBy({ by: ['itemId', 'unitId', 'movement'], where: { storeId: store.id }, _sum: { qty: true } }),
      staffIds(store.authorizedPersonnel).length
        ? this.prisma.employee.findMany({ where: { id: { in: staffIds(store.authorizedPersonnel) } }, select: { id: true, firstName: true, lastName: true } })
        : Promise.resolve([] as Array<{ id: number; firstName: string; lastName: string }>),
      store.sourceStoreId ? this.prisma.store.findUnique({ where: { id: store.sourceStoreId }, select: { id: true, name: true } }) : Promise.resolve(null),
    ]);
    const flow = new Map<string, Partial<Record<Movement, number>>>();
    for (const f of flows) {
      const key = `${f.itemId}-${f.unitId}`;
      const cur = flow.get(key) ?? {};
      if (f.movement) cur[f.movement as Movement] = num(f._sum.qty);
      flow.set(key, cur);
    }
    const data = rows.map((r) => {
      const f = flow.get(`${r.itemId}-${r.unitId}`) ?? {};
      const normal = num(r.item.price);
      const price = r.sellingPrice === null ? normal : num(r.sellingPrice);
      return {
        id: r.id,
        itemId: r.itemId,
        unitId: r.unitId,
        name: r.item.name,
        barcode: r.item.barcode,
        category: r.item.category?.name ?? null,
        unit: r.unit.abr || r.unit.name,
        qty: r.qty,
        normalPrice: normal,
        sellingPrice: r.sellingPrice === null ? null : num(r.sellingPrice),
        price,
        value: money(r.qty * price),
        received: f.TRANSFER_IN ?? 0,
        added: f.RESTOCK ?? 0,
        sold: money((f.SALE ?? 0) - (f.VOID ?? 0)),
        returned: f.RETURN ?? 0,
        writtenOff: f.WRITE_OFF ?? 0,
      };
    });
    return {
      status: 200,
      data: {
        exhibition: { id: e.id, name: e.name, status: e.status },
        store: { id: store.id, name: store.name, sourceStore: source, staff: staff.map((p) => ({ id: p.id, name: personName(p) })), canWork: canWorkAt(user, store) },
        rows: data,
        totals: { lines: data.filter((r) => r.qty > 0).length, value: money(data.reduce((a, r) => a + Math.max(0, r.value), 0)) },
      },
      message: store.name,
    };
  }

  /** Store name, staff list and usual main store. */
  async updateSettings(exhibitionId: number, body: { name?: unknown; staff?: unknown; sourceStoreId?: unknown }, user: AuthenticatedUser, quiet = false) {
    if (!isFullAccess(user) && !hasPermission(user, PERMISSIONS.EXHIBITION)) throw new ForbiddenException('You may not change exhibition settings');
    const e = await loadExhibition(this.prisma, exhibitionId);
    const store = await storeOf(this.prisma, e);
    const data: Prisma.ExhibitionStoreUncheckedUpdateInput = {};
    if (body.name !== undefined) data.name = requireText(body.name, 'name', 'the store name', 191);
    if (body.staff !== undefined) {
      const ids = staffIds(body.staff as Prisma.JsonValue);
      const found = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true } }) : [];
      data.authorizedPersonnel = found.map((f) => f.id);
    }
    if (body.sourceStoreId !== undefined) {
      const id = optionalId(body.sourceStoreId, 'sourceStoreId', 'the main store');
      if (id && !(await this.prisma.store.findUnique({ where: { id }, select: { id: true } }))) throw invalid('sourceStoreId', 'That store no longer exists');
      data.sourceStoreId = id;
    }
    try {
      await this.prisma.exhibitionStore.update({ where: { id: store.id }, data });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw invalid('name', 'This exhibition already has a store with that name');
      throw err;
    }
    if (quiet) return { status: 200, data: null, message: 'Saved' };
    return { ...(await this.get(exhibitionId, user)), message: 'Store settings saved' };
  }

  // ---------------------------------------------------------------- stock in / out

  /** Move stock from a main store into the exhibition store. */
  async transferIn(exhibitionId: number, body: { fromStoreId?: unknown; lines?: unknown; note?: unknown }, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    assertNotClosed(e, user, 'move stock in');
    const store = await storeOf(this.prisma, e);
    assertCanWork(user, store, e.name);
    const fromStoreId = toId(body.fromStoreId ?? store.sourceStoreId, 'fromStoreId', 'the main store to take stock from');
    const main = await this.prisma.store.findUnique({ where: { id: fromStoreId } });
    if (!main) throw invalid('fromStoreId', 'That store no longer exists');
    assertStoreAccess(user, main);
    const lines = readLines(body.lines);
    const names = await namesFor(this.prisma, lines);
    const note = cleanText(body.note, 191);
    const prices = new Map<string, number>();
    if (Array.isArray(body.lines)) {
      for (const l of body.lines as Array<{ itemId?: unknown; unitId?: unknown; price?: unknown }>) {
        const p = Number(l?.price);
        if (l?.price !== undefined && l?.price !== null && l?.price !== '' && Number.isFinite(p) && p >= 0) prices.set(`${Number(l.itemId)}-${Number(l.unitId)}`, money(p));
      }
    }

    await this.prisma.$transaction(async (tx) => {
      for (const l of lines) {
        // Out of the main store, only if there is enough (checked in the same statement).
        const taken = await tx.productInventory.updateMany({ where: { itemId: l.itemId, storeId: main.id, unitId: l.unitId, qty: { gte: l.qty } }, data: { qty: { decrement: l.qty } } });
        if (!taken.count) {
          const have = await tx.productInventory.findUnique({ where: { itemId_storeId_unitId: { itemId: l.itemId, storeId: main.id, unitId: l.unitId } }, select: { qty: true } });
          throw invalid('lines', `Not enough ${names.item(l.itemId).name} in ${main.name}: ${have ? `${have.qty} ${names.unitLabel(l.unitId)} there` : `none in ${names.unitLabel(l.unitId)}`}, ${l.qty} needed.`);
        }
        const left = await tx.productInventory.findUnique({ where: { itemId_storeId_unitId: { itemId: l.itemId, storeId: main.id, unitId: l.unitId } }, select: { qty: true } });
        await tx.inventoryRecord.create({
          data: {
            category: 'DEPLETION',
            itemId: l.itemId,
            storeId: main.id,
            unitId: l.unitId,
            qty: l.qty,
            remainingQuantity: left?.qty ?? 0,
            source: `To exhibition: ${e.name}`.slice(0, 191),
            description: note ?? `Sent to ${store.name}`.slice(0, 191),
            recordedBy: user.id,
          },
        });
        // Into the exhibition store.
        const price = prices.get(`${l.itemId}-${l.unitId}`);
        const inv = await tx.exhibitionInventory.upsert({
          where: { storeId_itemId_unitId: { storeId: store.id, itemId: l.itemId, unitId: l.unitId } },
          create: { storeId: store.id, itemId: l.itemId, unitId: l.unitId, qty: l.qty, category: 'TRANSFER', ...(price !== undefined ? { sellingPrice: price } : {}) },
          update: { qty: { increment: l.qty }, ...(price !== undefined ? { sellingPrice: price } : {}) },
        });
        await this.log(tx, store.id, 'TRANSFER_IN', l, inv.qty, user.id, { mainStoreId: main.id, source: `From ${main.name}`, description: note });
      }
      if (!store.sourceStoreId) await tx.exhibitionStore.update({ where: { id: store.id }, data: { sourceStoreId: main.id } });
    });
    const what = lines.length === 1 ? names.item(lines[0].itemId).name : `${lines.length} items`;
    return { ...(await this.get(exhibitionId, user)), message: `${what} moved from ${main.name} to ${store.name}` };
  }

  /** Send stock back to a main store: some lines, or everything left (all: true). */
  async returnStock(exhibitionId: number, body: { toStoreId?: unknown; lines?: unknown; all?: unknown; note?: unknown }, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    const store = await storeOf(this.prisma, e);
    assertCanWork(user, store, e.name);
    const toStoreId = toId(body.toStoreId ?? store.sourceStoreId, 'toStoreId', 'the main store to return the stock to');
    const main = await this.prisma.store.findUnique({ where: { id: toStoreId } });
    if (!main) throw invalid('toStoreId', 'That store no longer exists');
    assertStoreAccess(user, main);
    const all = body.all === true || body.all === 'true';
    const lines = all
      ? (await this.prisma.exhibitionInventory.findMany({ where: { storeId: store.id, qty: { gt: 0 } }, select: { itemId: true, unitId: true, qty: true } })).map((r) => ({ itemId: r.itemId, unitId: r.unitId, qty: r.qty }))
      : readLines(body.lines);
    if (!lines.length) throw new ConflictException(`${store.name} has no stock to return`);
    const names = await namesFor(this.prisma, lines);
    const note = cleanText(body.note, 191);

    await this.prisma.$transaction(async (tx) => {
      for (const l of lines) {
        const taken = await tx.exhibitionInventory.updateMany({ where: { storeId: store.id, itemId: l.itemId, unitId: l.unitId, qty: { gte: l.qty } }, data: { qty: { decrement: l.qty } } });
        if (!taken.count) throw invalid('lines', `${store.name} doesn't have ${l.qty} ${names.unitLabel(l.unitId)} of ${names.item(l.itemId).name} to return`);
        const left = await tx.exhibitionInventory.findUnique({ where: { storeId_itemId_unitId: { storeId: store.id, itemId: l.itemId, unitId: l.unitId } }, select: { qty: true } });
        const back = await tx.productInventory.upsert({
          where: { itemId_storeId_unitId: { itemId: l.itemId, storeId: main.id, unitId: l.unitId } },
          create: { itemId: l.itemId, storeId: main.id, unitId: l.unitId, qty: l.qty },
          update: { qty: { increment: l.qty } },
        });
        await tx.inventoryRecord.create({
          data: {
            category: 'RESTOCK',
            itemId: l.itemId,
            storeId: main.id,
            unitId: l.unitId,
            qty: l.qty,
            remainingQuantity: back.qty,
            source: `Back from exhibition: ${e.name}`.slice(0, 191),
            description: note ?? `Returned from ${store.name}`.slice(0, 191),
            recordedBy: user.id,
          },
        });
        await this.log(tx, store.id, 'RETURN', l, left?.qty ?? 0, user.id, { mainStoreId: main.id, source: `To ${main.name}`, description: note });
      }
    });
    return { status: 200, data: { lines: lines.length }, message: `${lines.length === 1 ? names.item(lines[0].itemId).name : `${lines.length} items`} returned to ${main.name}` };
  }

  /** Stock count: set what is physically there. The difference is logged. */
  async count(exhibitionId: number, body: { lines?: unknown; note?: unknown }, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    assertNotClosed(e, user, 'count stock');
    const store = await storeOf(this.prisma, e);
    assertCanWork(user, store, e.name);
    const lines = readLines(body.lines, { allowZero: true });
    const names = await namesFor(this.prisma, lines);
    const note = cleanText(body.note, 150);
    let changed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const l of lines) {
        const key = { storeId_itemId_unitId: { storeId: store.id, itemId: l.itemId, unitId: l.unitId } };
        const before = await tx.exhibitionInventory.findUnique({ where: key, select: { qty: true } });
        if (!before) throw invalid('lines', `${names.item(l.itemId).name} isn't stocked here. Move it in from a main store first.`);
        if (before.qty === l.qty) continue;
        changed += 1;
        await tx.exhibitionInventory.update({ where: key, data: { qty: l.qty } });
        const diff = money(l.qty - before.qty);
        await this.log(tx, store.id, 'COUNT', l, l.qty, user.id, { source: 'Stock count', description: `Counted ${l.qty} (was ${before.qty}, ${diff > 0 ? '+' : ''}${diff})${note ? `. ${note}` : ''}` });
      }
    });
    return { ...(await this.get(exhibitionId, user)), message: changed ? `Stock count saved: ${changed} item${changed === 1 ? '' : 's'} changed` : 'Stock count matches: nothing changed' };
  }

  /** Damaged, expired, lost or given away as samples. */
  async writeOff(exhibitionId: number, body: { lines?: unknown; reason?: unknown }, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    assertNotClosed(e, user, 'write off stock');
    const store = await storeOf(this.prisma, e);
    assertCanWork(user, store, e.name);
    const reason = requireText(body.reason, 'reason', 'why the stock is being written off', 150);
    const lines = readLines(body.lines);
    const names = await namesFor(this.prisma, lines);
    await this.prisma.$transaction(async (tx) => {
      for (const l of lines) {
        const taken = await tx.exhibitionInventory.updateMany({ where: { storeId: store.id, itemId: l.itemId, unitId: l.unitId, qty: { gte: l.qty } }, data: { qty: { decrement: l.qty } } });
        if (!taken.count) throw invalid('lines', `${store.name} doesn't have ${l.qty} ${names.unitLabel(l.unitId)} of ${names.item(l.itemId).name}`);
        const left = await tx.exhibitionInventory.findUnique({ where: { storeId_itemId_unitId: { storeId: store.id, itemId: l.itemId, unitId: l.unitId } }, select: { qty: true } });
        await this.log(tx, store.id, 'WRITE_OFF', l, left?.qty ?? 0, user.id, { source: 'Written off', description: reason });
      }
    });
    return { ...(await this.get(exhibitionId, user)), message: 'Write-off recorded' };
  }

  /** Exhibition prices: a price per item, or null to use the item's normal price. */
  async setPrices(exhibitionId: number, body: { lines?: unknown }, user: AuthenticatedUser) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    const store = await storeOf(this.prisma, e);
    assertCanWork(user, store, e.name);
    if (!Array.isArray(body.lines) || !body.lines.length) throw invalid('lines', 'Choose at least one price to change');
    const changes = (body.lines as Array<{ itemId?: unknown; unitId?: unknown; price?: unknown }>).slice(0, 300).map((l) => {
      const itemId = toId(l?.itemId, 'lines', 'the item');
      const unitId = toId(l?.unitId, 'lines', 'the unit');
      if (l?.price === null || l?.price === '' || l?.price === undefined) return { itemId, unitId, price: null };
      const p = Number(String(l.price).replace(/,/g, ''));
      if (!Number.isFinite(p) || p < 0) throw invalid('lines', 'Prices must be 0 or more');
      return { itemId, unitId, price: money(p) };
    });
    await this.prisma.$transaction(
      changes.map((c) => this.prisma.exhibitionInventory.updateMany({ where: { storeId: store.id, itemId: c.itemId, unitId: c.unitId }, data: { sellingPrice: c.price } })),
    );
    return { ...(await this.get(exhibitionId, user)), message: changes.length === 1 ? 'Price saved' : `${changes.length} prices saved` };
  }

  // ---------------------------------------------------------------- history

  async movements(exhibitionId: number, q: { page?: string; movement?: string; itemId?: string }) {
    const e = await loadExhibition(this.prisma, exhibitionId);
    const store = await storeOf(this.prisma, e);
    const page = Math.max(1, Number(q.page) || 1);
    const take = 40;
    const where: Prisma.ExhibitionInventoryRecordWhereInput = {
      storeId: store.id,
      ...(q.movement && q.movement in MOVEMENTS ? { movement: q.movement } : {}),
      ...(Number(q.itemId) > 0 ? { itemId: Number(q.itemId) } : {}),
    };
    const [rows, total, mains] = await Promise.all([
      this.prisma.exhibitionInventoryRecord.findMany({
        where,
        include: { item: { select: { id: true, name: true } }, unit: { select: { name: true, abr: true } }, employee: { select: { firstName: true, lastName: true } } },
        orderBy: { id: 'desc' },
        skip: (page - 1) * take,
        take,
      }),
      this.prisma.exhibitionInventoryRecord.count({ where }),
      this.prisma.store.findMany({ select: { id: true, name: true } }),
    ]);
    const mainName = new Map(mains.map((m) => [m.id, m.name]));
    return {
      status: 200,
      data: {
        rows: rows.map((r) => ({
          id: r.id,
          createdAt: r.createdAt,
          movement: r.movement ?? r.category,
          label: (r.movement && MOVEMENTS[r.movement as Movement]) || r.category,
          item: r.item.name,
          itemId: r.item.id,
          unit: r.unit.abr || r.unit.name,
          qty: r.qty,
          balanceAfter: r.balanceAfter,
          mainStore: r.mainStoreId ? (mainName.get(r.mainStoreId) ?? null) : null,
          reference: r.reference,
          source: r.source,
          description: r.description,
          by: personName(r.employee),
        })),
        total,
        page,
        pageSize: take,
      },
      message: 'Stock history',
    };
  }

  /** Stock in a main store, to choose what to send to the exhibition. */
  async mainStoreStock(storeId: number, user: AuthenticatedUser) {
    const main = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!main) throw new NotFoundException('That store no longer exists');
    assertStoreAccess(user, main);
    const rows = await this.prisma.productInventory.findMany({
      where: { storeId, qty: { gt: 0 } },
      include: { item: { select: { id: true, name: true, price: true, barcode: true, category: { select: { name: true } } } }, unit: { select: { id: true, name: true, abr: true } } },
      orderBy: { item: { name: 'asc' } },
    });
    return {
      status: 200,
      data: rows.map((r) => ({ itemId: r.itemId, unitId: r.unitId, name: r.item.name, barcode: r.item.barcode, category: r.item.category?.name ?? null, unit: r.unit.abr || r.unit.name, qty: r.qty, price: num(r.item.price) })),
      message: main.name,
    };
  }

  /** One line in the exhibition stock log. */
  async log(
    tx: Prisma.TransactionClient,
    storeId: number,
    movement: Movement,
    l: { itemId: number; unitId: number; qty: number },
    balanceAfter: number,
    userId: number,
    extra: { mainStoreId?: number; reference?: string; source: string; description?: string | null },
  ) {
    const category = movement === 'TRANSFER_IN' || movement === 'RETURN' ? 'TRANSFER' : movement === 'COUNT' ? 'ADJUSTMENT' : movement === 'SALE' || movement === 'WRITE_OFF' ? 'DEPLETION' : 'RESTOCK';
    await tx.exhibitionInventoryRecord.create({
      data: {
        storeId,
        category,
        movement,
        itemId: l.itemId,
        unitId: l.unitId,
        qty: l.qty,
        balanceAfter,
        mainStoreId: extra.mainStoreId ?? null,
        reference: extra.reference ?? null,
        source: extra.source.slice(0, 191),
        description: extra.description ? extra.description.slice(0, 191) : null,
        recordedBy: userId,
      },
    });
  }
}
