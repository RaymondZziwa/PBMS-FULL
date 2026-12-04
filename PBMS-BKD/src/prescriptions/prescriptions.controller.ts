import { Body, Controller, Get, NotFoundException, Param, Post, Query, Res, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { join } from 'path';
import { promises as fs } from 'fs';
import { CurrentUser, SignedIn } from 'src/auth/decorators';
import type { AuthenticatedUser } from 'src/auth/permissions';
import { PrescriptionAccessGuard } from './prescription-access.guard';
import { MAX_FILE_BYTES, MAX_FILES, MIME_BY_EXT, PRESCRIPTION_DIR, SAFE_NAME } from './prescription-files';
import { PrescriptionsService } from './prescriptions.service';

/** The PBPD app (Prof Bioresearch Prescription Database). Signed in + prescription access. */
@Controller('api/pbd')
@SignedIn()
@UseGuards(PrescriptionAccessGuard)
export class PrescriptionsController {
  constructor(private readonly service: PrescriptionsService) {}

  @Get('summary')
  summary(@CurrentUser() user: AuthenticatedUser) {
    return this.service.summary(user.id);
  }

  @Get('clients')
  clients(@Query() query: { search?: string; take?: string }) {
    return this.service.clients(query);
  }

  @Get('clients/:id')
  client(@Param('id') id: string) {
    return this.service.client(id);
  }

  @Get('prescribers')
  prescribers() {
    return this.service.prescribers();
  }

  @Get('prescriptions')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: Record<string, string | undefined>) {
    return this.service.list(user.id, query);
  }

  @Get('prescriptions/compare')
  compare(@Query('ids') ids: string) {
    return this.service.many(ids);
  }

  @Get('prescriptions/:id')
  one(@Param('id') id: string) {
    return this.service.one(id);
  }

  @Post('prescriptions')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, { storage: memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES, fields: 10 } }))
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: Record<string, unknown>, @UploadedFiles() files: Express.Multer.File[]) {
    return this.service.create(user.id, body, files);
  }

  /** Prescription photos, only for signed-in staff with access. */
  @Get('files/:name')
  async file(@Param('name') name: string, @Res() res: Response) {
    if (!SAFE_NAME.test(name)) throw new NotFoundException('Photo not found');
    const path = join(PRESCRIPTION_DIR, name);
    try {
      await fs.access(path);
    } catch {
      throw new NotFoundException('Photo not found');
    }
    const ext = name.split('.').pop()!.toLowerCase();
    res.setHeader('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
    res.setHeader('Content-Disposition', 'inline');
    res.sendFile(path);
  }
}
