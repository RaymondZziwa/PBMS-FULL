import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Public } from 'src/auth/decorators';
import { MarzSettlementService } from './marz/marz-settlement.service';

/**
 * MarzPay reports finished transactions here. Set MARZ_CALLBACK_URL to
 * https://<your api>/api/payments/marzpay/callback (the older
 * /api/transactions/marz-callback works too).
 */
@Controller('api/payments/marzpay')
export class MarzPayController {
  constructor(private readonly settlement: MarzSettlementService) {}

  @Public()
  @Post('callback')
  @HttpCode(HttpStatus.OK)
  async callback(@Body() body: Record<string, unknown>) {
    return this.settlement.handleCallback(body);
  }
}
