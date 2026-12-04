import { Module } from '@nestjs/common';
import { PrescriptionsController } from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';
import { PrescriptionAccessGuard } from './prescription-access.guard';

@Module({
  controllers: [PrescriptionsController],
  providers: [PrescriptionsService, PrescriptionAccessGuard],
})
export class PrescriptionsModule {}
