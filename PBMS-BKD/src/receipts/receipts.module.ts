import { Module } from '@nestjs/common';
import { ReceiptsController } from './receipts.controller';

/** Receipt look-up across every till. Numbers are issued by receipt-numbers.ts. */
@Module({ controllers: [ReceiptsController] })
export class ReceiptsModule {}
