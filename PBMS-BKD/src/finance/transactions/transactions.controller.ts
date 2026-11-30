import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { TransactionService } from './transactions.service';
import { CurrentUser, Public, RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS } from 'src/auth/permissions';
import type { AuthenticatedUser } from 'src/auth/permissions';

@Controller('api/transactions')
@RequirePermissions(PERMISSIONS.FINANCE)
export class TransactionsController {
  constructor(private readonly transactions: TransactionService) {}

  /** Every MarzPay transaction. Filters: status (or OPEN), purpose, direction, from, to, search, page. */
  @Get('all')
  list(@Query() q: Record<string, string | undefined>) {
    return this.transactions.list(q);
  }

  @Get('marz-balance')
  marzBalance() {
    return this.transactions.marzBalance();
  }

  @Get('details/:id')
  one(@Param('id', ParseIntPipe) id: number) {
    return this.transactions.one(id);
  }

  @Post(':id/refresh')
  refresh(@Param('id', ParseIntPipe) id: number) {
    return this.transactions.refresh(id);
  }

  /** Wallet → verified bank account or mobile money channel. */
  @Post('withdraw')
  withdraw(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.transactions.withdraw(body, user.id);
  }

  /** Wallet → any mobile money number. */
  @Post('send-mobile-money')
  sendMoney(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.transactions.sendMoney(body, user.id);
  }

  /** Wallet → electricity or water bill for a saved, verified meter. */
  @RequirePermissions(PERMISSIONS.FINANCE, PERMISSIONS.EXPENSES)
  @Post('pay-bill')
  payBill(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.transactions.payBill(body, user.id);
  }

  @Get('bank-transfer-status/:reference')
  bankTransferStatus(@Param('reference') reference: string) {
    return this.transactions.checkBankTransferStatus(reference);
  }

  /** The POS waiting screen polls this for mobile money sales. */
  @RequirePermissions(PERMISSIONS.FINANCE, PERMISSIONS.SALES, PERMISSIONS.EXHIBITION)
  @Get('payment-status/:reference')
  paymentStatus(@Param('reference') reference: string) {
    return this.transactions.checkPaymentStatus(reference);
  }

  /** Older MarzPay callback URL; same as POST /api/payments/marzpay/callback. */
  @Public()
  @Post('marz-callback')
  @HttpCode(HttpStatus.OK)
  marzCallback(@Body() body: Record<string, unknown>) {
    return this.transactions.marzCallback(body);
  }
}
