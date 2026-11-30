import { Global, Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from 'src/prisma/prisma.module';
import { MarzClient } from './marz.client';
import { MarzLedgerService } from './marz-ledger.service';
import { MarzSettlementService } from './marz-settlement.service';
import { MarzPayController } from '../marzpay.controller';

/** MarzPay for the whole system: one client, one ledger, one callback. */
@Global()
@Module({
  imports: [HttpModule, ConfigModule, PrismaModule],
  controllers: [MarzPayController],
  providers: [MarzClient, MarzLedgerService, MarzSettlementService],
  exports: [MarzClient, MarzLedgerService, MarzSettlementService],
})
export class MarzModule {}
