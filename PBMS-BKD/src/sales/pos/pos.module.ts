import { Module } from '@nestjs/common';
import { SalesController } from './pos.controller';
import { SalesService } from './pos.service';

/** POS sales. Mobile money goes through MarzModule (global). */
@Module({
  controllers: [SalesController],
  providers: [SalesService],
})
export class PosModule {}
