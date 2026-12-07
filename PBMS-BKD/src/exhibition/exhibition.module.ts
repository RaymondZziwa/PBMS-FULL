import { Module } from '@nestjs/common';
import { ExhibitionController } from './exhibition.controller';
import { ExhibitionService } from './exhibition.service';
import { ExhibitionStoreController } from './exhibitionStore.controller';
import { ExhibitionStoreService } from './exhibitionStore.service';
import { ExhibitionSalesController } from './exhibitionSale.controller';
import { ExhibitionSalesService } from './exhibitionSale.service';
import { ExhibitionExpensesController } from './exhibitionExpenses.controller';
import { ExhibitionExpensesService } from './exhibitionExpenses.service';

/**
 * Exhibitions. Each one has its own store (stock moved in from a main store
 * and back), its own till (receipts EXR-2026-000123) and its own expenses.
 * Routes are all under /api/exhibitions; ExhibitionController is first so its
 * fixed paths (fetch-all, expense-categories) win over :id.
 */
@Module({
  controllers: [ExhibitionController, ExhibitionStoreController, ExhibitionSalesController, ExhibitionExpensesController],
  providers: [ExhibitionService, ExhibitionStoreService, ExhibitionSalesService, ExhibitionExpensesService],
  exports: [ExhibitionService, ExhibitionStoreService, ExhibitionSalesService, ExhibitionExpensesService],
})
export class ExhibitionModule {}
