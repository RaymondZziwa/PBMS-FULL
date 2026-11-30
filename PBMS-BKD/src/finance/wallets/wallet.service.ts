import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { GenericResponse } from 'src/utils/genericResponse';

const text = (v: unknown, max: number) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

/**
 * Internal wallets: where PBMS counts money received through MarzPay
 * (sales, tickets, the club) and pays out from. One wallet each can be the
 * sales wallet and the tickets wallet.
 */
@Injectable()
export class WalletService {
  constructor(private readonly prismaService: PrismaService) {}

  async create(body: Record<string, unknown>): Promise<GenericResponse> {
    const name = text(body?.name, 120);
    if (!name) throw new BadRequestException({ statusCode: 400, message: 'Enter the wallet name', field: 'name' });
    if (await this.prismaService.wallet.findFirst({ where: { name }, select: { id: true } })) {
      throw new ConflictException({ statusCode: 409, message: `There is already a wallet called ${name}`, field: 'name' });
    }
    const wallet = await this.prismaService.wallet.create({ data: { name, purpose: text(body?.purpose, 191), canBeDeleted: true } });
    return { status: 201, data: wallet, message: `${name} created` };
  }

  async findAll(): Promise<GenericResponse> {
    const wallets = await this.prismaService.wallet.findMany({ orderBy: { createdAt: 'asc' } });
    return { status: 200, data: wallets, message: 'Wallets fetched successfully' };
  }

  private async toggle(id: string, flag: 'isForSales' | 'isForTickets', label: string): Promise<GenericResponse> {
    const walletId = parseInt(id, 10);
    return this.prismaService.$transaction(async (tx) => {
      const wallet = await tx.wallet.findUnique({ where: { id: walletId } });
      if (!wallet) throw new NotFoundException('Wallet not found');
      if (wallet.isForClub) throw new BadRequestException('The Monk Club wallet only receives club payments');
      const turnOn = !wallet[flag];
      if (turnOn) await tx.wallet.updateMany({ where: { id: { not: walletId }, [flag]: true }, data: { [flag]: false } });
      const updated = await tx.wallet.update({ where: { id: walletId }, data: { [flag]: turnOn } });
      return { status: 200, data: updated, message: turnOn ? `${wallet.name} now receives ${label}` : `${wallet.name} no longer receives ${label}` };
    });
  }

  toggleWallet(id: string) {
    return this.toggle(id, 'isForSales', 'POS mobile money');
  }

  toggleWalletForTicketSales(id: string) {
    return this.toggle(id, 'isForTickets', 'ticket payments');
  }

  async update(id: number, body: Record<string, unknown>): Promise<GenericResponse> {
    const wallet = await this.prismaService.wallet.findUnique({ where: { id } });
    if (!wallet) throw new NotFoundException('Wallet not found');
    const name = text(body?.name, 120) ?? wallet.name;
    if (name !== wallet.name && (await this.prismaService.wallet.findFirst({ where: { name, NOT: { id } }, select: { id: true } }))) {
      throw new ConflictException({ statusCode: 409, message: `There is already a wallet called ${name}`, field: 'name' });
    }
    const updated = await this.prismaService.wallet.update({ where: { id }, data: { name, purpose: body?.purpose === undefined ? wallet.purpose : text(body.purpose, 191) } });
    return { status: 200, data: updated, message: `${name} saved` };
  }

  /** Only empty wallets that aren't in use and have no payout history can be deleted. */
  async remove(id: number): Promise<GenericResponse> {
    const wallet = await this.prismaService.wallet.findUnique({ where: { id }, include: { _count: { select: { WithdrawHistory: true, Withdraw: true, Event: true } } } });
    if (!wallet) throw new NotFoundException('Wallet not found');
    if (wallet.isForSales || wallet.isForTickets || wallet.isForClub) throw new ConflictException(`${wallet.name} is in use. Choose another wallet for its role first.`);
    if (Number(wallet.balance) !== 0) throw new ConflictException(`${wallet.name} still holds UGX ${Number(wallet.balance).toLocaleString('en-US')}. Withdraw it first.`);
    if (wallet._count.WithdrawHistory || wallet._count.Withdraw || wallet._count.Event) throw new ConflictException(`${wallet.name} has history, so it can't be deleted`);
    await this.prismaService.wallet.delete({ where: { id } });
    return { status: 200, data: { id }, message: `${wallet.name} deleted` };
  }
}
