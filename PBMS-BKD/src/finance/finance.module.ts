import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';
import { PrismaModule } from '../prisma/prisma.module';
import { WalletController } from './wallets/wallet.controller';
import { ChannelController } from './withdraw-channels/channel.controller';
import { WalletService } from './wallets/wallet.service';
import { ChannelService } from './withdraw-channels/channel.service';
import { TransactionsController } from './transactions/transactions.controller';
import { TransactionService } from './transactions/transactions.service';

/** Wallets, withdraw channels and MarzPay transactions (MarzModule is global). */
@Module({
  imports: [PrismaModule, ConfigModule, HttpModule],
  controllers: [WalletController, ChannelController, TransactionsController],
  providers: [WalletService, ChannelService, TransactionService],
})
export class FinanceModule {}
