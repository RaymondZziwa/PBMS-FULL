import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS, type AuthenticatedUser } from 'src/auth/permissions';
import { ExhibitionSalesService } from './exhibitionSale.service';

/** The exhibition till and its sales. */
@Controller('api/exhibitions')
@RequirePermissions(PERMISSIONS.EXHIBITION)
export class ExhibitionSalesController {
  constructor(private readonly svc: ExhibitionSalesService) {}

  /** Open exhibitions this person can sell at. */
  @Get('pos/mine')
  myTills(@CurrentUser() user: AuthenticatedUser) {
    return this.svc.myTills(user);
  }

  @Get('sales/:saleId')
  one(@Param('saleId', ParseIntPipe) saleId: number) {
    return this.svc.one(saleId);
  }

  @Post('sales/:saleId/payments')
  addPayment(@Param('saleId', ParseIntPipe) saleId: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.addPayment(saleId, body, user);
  }

  @Post('sales/:saleId/void')
  voidSale(@Param('saleId', ParseIntPipe) saleId: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.voidSale(saleId, body, user);
  }

  @Get(':id/pos')
  catalog(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.catalog(id, user);
  }

  @Get(':id/sales')
  list(@Param('id', ParseIntPipe) id: number, @Query() q: { search?: string; status?: string; page?: string; voided?: string }) {
    return this.svc.list(id, q);
  }

  @Post(':id/sales')
  create(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.create(id, body, user);
  }
}
