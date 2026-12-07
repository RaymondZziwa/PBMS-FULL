import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS, type AuthenticatedUser } from 'src/auth/permissions';
import { ExhibitionStoreService } from './exhibitionStore.service';

/** The exhibition's own store: stock in from a main store, counts, write-offs, prices, returns. */
@Controller('api/exhibitions')
@RequirePermissions(PERMISSIONS.EXHIBITION)
export class ExhibitionStoreController {
  constructor(private readonly svc: ExhibitionStoreService) {}

  /** A main store's stock, to choose what to send to an exhibition. */
  @Get('main-stores/:storeId/stock')
  mainStoreStock(@Param('storeId', ParseIntPipe) storeId: number, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.mainStoreStock(storeId, user);
  }

  @Get(':id/store')
  get(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.get(id, user);
  }

  @Patch(':id/store')
  settings(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.updateSettings(id, body, user);
  }

  @Post(':id/store/transfer-in')
  transferIn(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.transferIn(id, body, user);
  }

  @Post(':id/store/return')
  async returnStock(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    const r = await this.svc.returnStock(id, body, user);
    return { ...(await this.svc.get(id, user)), message: r.message };
  }

  @Post(':id/store/count')
  count(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.count(id, body, user);
  }

  @Post(':id/store/write-off')
  writeOff(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.writeOff(id, body, user);
  }

  @Post(':id/store/prices')
  prices(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.setPrices(id, body, user);
  }

  @Get(':id/store/movements')
  movements(@Param('id', ParseIntPipe) id: number, @Query() q: { page?: string; movement?: string; itemId?: string }) {
    return this.svc.movements(id, q);
  }
}
