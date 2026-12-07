import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS, type AuthenticatedUser } from 'src/auth/permissions';
import { ExhibitionExpensesService } from './exhibitionExpenses.service';

/** Expenses, always for one exhibition. */
@Controller('api/exhibitions')
@RequirePermissions(PERMISSIONS.EXHIBITION)
export class ExhibitionExpensesController {
  constructor(private readonly svc: ExhibitionExpensesService) {}

  @Patch('expenses/:expenseId')
  update(@Param('expenseId', ParseIntPipe) expenseId: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.update(expenseId, body, user);
  }

  @Delete('expenses/:expenseId')
  remove(@Param('expenseId', ParseIntPipe) expenseId: number, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.remove(expenseId, user);
  }

  @Get(':id/expenses')
  list(@Param('id', ParseIntPipe) id: number, @Query() q: { category?: string; search?: string }) {
    return this.svc.list(id, q);
  }

  @Post(':id/expenses')
  create(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.create(id, body, user);
  }
}
