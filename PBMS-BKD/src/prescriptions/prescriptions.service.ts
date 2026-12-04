import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { phoneCandidates } from 'src/utils/phone';
import { fileNameOf, savePrescriptionImages } from './prescription-files';

const bad = (field: string, message: string) => new BadRequestException({ statusCode: 400, message, field });
const toId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const clean = (v: unknown, max: number) => {
  const s = String(v ?? '').replace(/\r\n/g, '\n').trim();
  return s ? s.slice(0, max) : null;
};
/** "2026-12-04" (Kampala) -> start of that day. */
const day = (v: unknown, endOfDay = false) => {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(`${s}T00:00:00+03:00`);
  if (Number.isNaN(d.getTime())) return undefined;
  if (endOfDay) d.setDate(d.getDate() + 1);
  return d;
};

const CLIENT_FIELDS = { id: true, firstName: true, lastName: true, phone: true } as const;
const PERSON = { id: true, firstName: true, lastName: true, profileImage: true } as const;
const LIST_SELECT = {
  id: true,
  clientId: true,
  images: true,
  notes: true,
  isReviewed: true,
  reviewNotes: true,
  createdAt: true,
  updatedAt: true,
  prescribedBy: true,
  client: { select: CLIENT_FIELDS },
  employee: { select: PERSON },
} satisfies Prisma.ClientPrescriptionSelect;

type Row = Prisma.ClientPrescriptionGetPayload<{ select: typeof LIST_SELECT }>;

/** Photos are handed out as protected API links, never as public file paths. */
const listOf = (raw: unknown): unknown[] => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v : [raw];
    } catch {
      return [raw];
    }
  }
  return [];
};
const shape = (p: Row) => {
  const images = listOf(p.images);
  return {
    id: p.id,
    clientId: p.clientId,
    notes: p.notes,
    isReviewed: p.isReviewed,
    reviewNotes: p.reviewNotes,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    client: p.client,
    prescriber: p.employee ? { id: p.employee.id, firstName: p.employee.firstName, lastName: p.employee.lastName } : null,
    images: images.map(fileNameOf).filter((n): n is string => !!n).map((n) => `/api/pbd/files/${n}`),
  };
};

@Injectable()
export class PrescriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Client lookup for the upload form and the clients page: only what PBPD needs. */
  async clients(query: { search?: string; take?: string }) {
    const take = Math.min(Math.max(Number(query.take) || 30, 1), 50);
    const q = clean(query.search, 60);
    let where: Prisma.ClientWhereInput = {};
    if (q) {
      const words = q.split(/\s+/).slice(0, 3);
      const digits = q.replace(/\D/g, '');
      where = {
        OR: [
          { AND: words.map((w) => ({ OR: [{ firstName: { contains: w } }, { lastName: { contains: w } }] })) },
          ...(digits.length >= 4 ? [{ phone: { in: phoneCandidates(q) } }, { phone: { contains: digits.slice(-9) } }] : []),
        ],
      };
    }
    const rows = await this.prisma.client.findMany({
      where,
      select: { ...CLIENT_FIELDS, _count: { select: { ClientPrescription: true } } },
      orderBy: q ? [{ firstName: 'asc' }, { lastName: 'asc' }] : { createdAt: 'desc' },
      take,
    });
    return {
      status: 200,
      data: rows.map(({ _count, ...c }) => ({ ...c, prescriptionCount: _count.ClientPrescription })),
    };
  }

  async client(idRaw: unknown) {
    const id = toId(idRaw);
    if (!id) throw new NotFoundException('Client not found');
    const client = await this.prisma.client.findUnique({ where: { id }, select: { ...CLIENT_FIELDS, createdAt: true } });
    if (!client) throw new NotFoundException('Client not found');
    const rows = await this.prisma.clientPrescription.findMany({ where: { clientId: id }, select: LIST_SELECT, orderBy: { createdAt: 'desc' }, take: 200 });
    return { status: 200, data: { client, prescriptions: rows.map(shape) } };
  }

  /** Everyone's prescriptions (or only mine), newest first, with filters. */
  async list(userId: number, query: Record<string, string | undefined>) {
    const page = Math.max(Number(query.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 24, 1), 60);
    const from = day(query.from);
    const to = day(query.to, true);
    const prescriber = query.mine === '1' ? userId : toId(query.prescriberId);
    const clientId = toId(query.clientId);
    const q = clean(query.search, 60);
    const where: Prisma.ClientPrescriptionWhereInput = {
      ...(prescriber ? { prescribedBy: prescriber } : {}),
      ...(clientId ? { clientId } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
      ...(query.reviewed === '1' ? { isReviewed: true } : query.reviewed === '0' ? { isReviewed: false } : {}),
      ...(q
        ? {
            OR: [
              { notes: { contains: q } },
              { client: { OR: [{ firstName: { contains: q } }, { lastName: { contains: q } }, { phone: { contains: q.replace(/\D/g, '') || q } }] } },
              ...q.split(/\s+/).slice(0, 2).map((w) => ({ client: { OR: [{ firstName: { contains: w } }, { lastName: { contains: w } }] } })),
            ],
          }
        : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.clientPrescription.count({ where }),
      this.prisma.clientPrescription.findMany({ where, select: LIST_SELECT, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { status: 200, data: rows.map(shape), total, page, pageSize };
  }

  async one(idRaw: unknown) {
    const id = toId(idRaw);
    if (!id) throw new NotFoundException('Prescription not found');
    const row = await this.prisma.clientPrescription.findUnique({ where: { id }, select: LIST_SELECT });
    if (!row) throw new NotFoundException('Prescription not found');
    return { status: 200, data: shape(row) };
  }

  /** Several at once, for the side-by-side comparison. */
  async many(idsRaw: unknown) {
    const ids = Array.from(new Set(String(idsRaw ?? '').split(',').map(toId).filter((n): n is number => !!n))).slice(0, 4);
    if (!ids.length) return { status: 200, data: [] };
    const rows = await this.prisma.clientPrescription.findMany({ where: { id: { in: ids } }, select: LIST_SELECT });
    const byId = new Map(rows.map((r) => [r.id, shape(r)]));
    return { status: 200, data: ids.map((id) => byId.get(id)).filter(Boolean) };
  }

  /** Colleagues who prescribe, with how many prescriptions each has uploaded. */
  async prescribers() {
    const counts = await this.prisma.clientPrescription.groupBy({ by: ['prescribedBy'], _count: { _all: true }, _max: { createdAt: true } });
    const people = await this.prisma.employee.findMany({
      where: { OR: [{ hasPrescriptionAccess: true, isActive: true }, { id: { in: counts.map((c) => c.prescribedBy) } }] },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    const byId = new Map(counts.map((c) => [c.prescribedBy, c]));
    return {
      status: 200,
      data: people.map((p) => ({ ...p, count: byId.get(p.id)?._count._all ?? 0, lastAt: byId.get(p.id)?._max.createdAt ?? null })),
    };
  }

  async summary(userId: number) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 3 * 3600_000);
    const [mine, mineMonth, team, teamMonth, reviewedMine] = await this.prisma.$transaction([
      this.prisma.clientPrescription.count({ where: { prescribedBy: userId } }),
      this.prisma.clientPrescription.count({ where: { prescribedBy: userId, createdAt: { gte: monthStart } } }),
      this.prisma.clientPrescription.count(),
      this.prisma.clientPrescription.count({ where: { createdAt: { gte: monthStart } } }),
      this.prisma.clientPrescription.count({ where: { prescribedBy: userId, isReviewed: true } }),
    ]);
    return { status: 200, data: { mine, mineMonth, team, teamMonth, reviewedMine } };
  }

  /** The prescriber is always the signed-in employee, never a value from the form. */
  async create(userId: number, body: Record<string, unknown>, files: Express.Multer.File[]) {
    const clientId = toId(body.clientId);
    if (!clientId) throw bad('clientId', 'Choose the client');
    const client = await this.prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
    if (!client) throw bad('clientId', 'That client no longer exists');
    const notes = clean(body.notes, 2000);
    const images = await savePrescriptionImages(files);
    const row = await this.prisma.clientPrescription.create({
      data: { clientId, images, notes, prescribedBy: userId },
      select: LIST_SELECT,
    });
    return { status: 201, message: `Prescription saved with ${images.length} photo${images.length === 1 ? '' : 's'}`, data: shape(row) };
  }
}
