import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS, type AuthenticatedUser } from 'src/auth/permissions';
import { ExhibitionService } from './exhibition.service';

/**
 * Exhibitions: list, create, edit, delete, open and close, and the overview.
 * The store, till and expenses have their own controllers under the same path.
 */
@Controller('api/exhibitions')
@RequirePermissions(PERMISSIONS.EXHIBITION)
export class ExhibitionController {
  constructor(private readonly svc: ExhibitionService) {}

  // Fixed paths first, so they are not read as an :id.
  @Get()
  list(@Query() q: { status?: string; search?: string }) {
    return this.svc.list(q);
  }

  /** Used by the exhibition report filters. */
  @Get('fetch-all')
  @RequirePermissions(PERMISSIONS.EXHIBITION, PERMISSIONS.REPORTS)
  legacyList() {
    return this.svc.legacyList();
  }

  @Get('expense-categories')
  expenseCategories() {
    return this.svc.expenseCategories();
  }

  @Post()
  create(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.create(body, user);
  }

  @Get(':id')
  dashboard(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.dashboard(id, user);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.update(id, body, user);
  }

  /** Older screens used PUT. */
  @Put('modify/:id')
  legacyUpdate(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.update(id, body, user);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.svc.remove(id);
  }

  @Post(':id/open')
  open(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.open(id, user);
  }

  @Post(':id/close')
  close(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    return this.svc.close(id, body, user);
  }
}
