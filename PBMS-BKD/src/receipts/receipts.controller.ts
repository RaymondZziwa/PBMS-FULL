import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS } from 'src/auth/permissions';
import { PrismaService } from 'src/prisma/prisma.service';
import { RECEIPT_PATTERN } from './receipt-numbers';

const KIND: Record<string, string> = { RCP: 'POS_SALE', MSG: 'MASSAGE_SALE', EXR: 'EXHIBITION_SALE', MCR: 'MONK_SHOP_ORDER' };

/**
 * Find any receipt by its number, whichever till issued it:
 * GET /api/receipts/RCP-2026-000123
 */
@Controller('api/receipts')
@RequirePermissions(PERMISSIONS.SALES, PERMISSIONS.EXHIBITION, PERMISSIONS.LOYALTY, PERMISSIONS.REPORTS)
export class ReceiptsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get(':number')
  async find(@Param('number') raw: string) {
    const number = String(raw ?? '').trim().toUpperCase();
    const m = RECEIPT_PATTERN.exec(number);
    if (!m) throw new NotFoundException('Receipt numbers look like RCP-2026-000123');
    const where = { receiptNumber: number };
    const staff = { select: { id: true, firstName: true, lastName: true } };
    let record: unknown = null;
    switch (m[1]) {
      case 'RCP':
        record = await this.prisma.sale.findUnique({ where, include: { client: true, store: { select: { id: true, name: true } }, employee: staff, SalePayments: true } });
        break;
      case 'MSG':
        record = await this.prisma.massageSales.findUnique({ where, include: { client: true, employee: staff, MassageServicePayments: true } });
        break;
      case 'EXR':
        record = await this.prisma.exhibitionSales.findUnique({ where, include: { client: true, employee: staff, exhibition: { select: { id: true, name: true, location: true } }, exhibitionStore: { select: { id: true, name: true } }, payments: true } });
        break;
      case 'MCR':
        record = await this.prisma.clubOrder.findUnique({ where, include: { items: true } });
        break;
    }
    if (!record) throw new NotFoundException(`No receipt ${number} was found`);
    return { status: 200, data: { kind: KIND[m[1]], receiptNumber: number, record }, message: 'Receipt found' };
  }
}
