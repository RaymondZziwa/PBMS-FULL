import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ChannelService } from './channel.service';
import { RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS } from 'src/auth/permissions';

@Controller('api/channels')
@RequirePermissions(PERMISSIONS.FINANCE)
export class ChannelController {
  constructor(private readonly channelService: ChannelService) {}

  @Post('create')
  create(@Body() body: Record<string, unknown>) {
    return this.channelService.create(body);
  }

  @RequirePermissions(PERMISSIONS.FINANCE, PERMISSIONS.LOYALTY)
  @Get('all')
  findAll() {
    return this.channelService.findAll();
  }

  @Patch('modify/:id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    return this.channelService.update(id, body);
  }

  @Delete('delete/:id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.channelService.remove(id);
  }

  @Get('bank-account/validation/:id')
  validateBankAccount(@Param('id') id: string) {
    return this.channelService.validateBankAccountDetails(id);
  }

  @Get('supported-banks')
  getSupportedBanks() {
    return this.channelService.getSupportedBanks();
  }

  @Get(':id/mobile-money/send-code')
  sendCode(@Param('id', ParseIntPipe) id: number) {
    return this.channelService.sendMobileMoneyVerificationCode(id);
  }

  @Post(':id/mobile-money/verify')
  verify(@Param('id', ParseIntPipe) id: number, @Body('code') code: string) {
    return this.channelService.validateMobileMoneyVerificationCode(id, code);
  }
}
