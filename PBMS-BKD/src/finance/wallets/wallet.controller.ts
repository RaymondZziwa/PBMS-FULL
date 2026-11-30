import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
} from '@nestjs/common';
import { WalletService } from './wallet.service';
import { RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS } from 'src/auth/permissions';

@Controller('api/wallets')
@RequirePermissions(PERMISSIONS.FINANCE)
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Post('create')
  create(@Body() body: Record<string, unknown>) {
    return this.walletService.create(body);
  }

  @RequirePermissions(PERMISSIONS.FINANCE, PERMISSIONS.SALES, PERMISSIONS.EXHIBITION, PERMISSIONS.LOYALTY, PERMISSIONS.EXPENSES)
  @Get('all')
  findAll() {
    return this.walletService.findAll();
  }

  @Patch('modify/:id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.walletService.update(parseInt(id), body);
  }

  @Post('toggle/:id')
  toggleWallet(@Param('id') id: string) {
    return this.walletService.toggleWallet(id);
  }

  @Post('toggle-for-ticket-sales/:id')
  toggleWalletForTicketSales(@Param('id') id: string) {
    return this.walletService.toggleWalletForTicketSales(id);
  }

  @Delete('delete/:id')
  remove(@Param('id') id: string) {
    return this.walletService.remove(parseInt(id));
  }
}
