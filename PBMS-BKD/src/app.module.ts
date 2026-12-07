import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { BranchModule } from './branches/branch.module';
import { PrismaModule } from './prisma/prisma.module';
import { RoleModule } from './roles/roles.module';
import { CompanyModule } from './company-profile/profile.module';
import { EventsModule } from './event/event.module';
import { ClientModule } from './sales/customers/customer.module';
import { PrescriptionsModule } from './prescriptions/prescriptions.module';
import { ExhibitionModule } from './exhibition/exhibition.module';
import { BankModule } from './chequeMgt/banks/bank.module';
import { ChequeModule } from './chequeMgt/chequeMgt/chequeMgt.module';
import { HumanResourceModule } from './humanResource/humanResource.module';
import { AuthModule } from './auth/auth.module';
import { InventoryModule } from './inventory/inventory.module';
import { ProjectsModule } from './projects/projects.module';
import { BranchExpenseModule } from './expenses/expenses.module';
import { PosModule } from './sales/pos/pos.module';
import { ReportsModule } from './reports/reports.module';
import { MassagePosModule } from './sales/massage/massagepos.module';
import { FarmModule } from './farm/farm.module';
import { ManufacturingModule } from './manufacturing/manufacturing.module';
import { ScheduleModule } from '@nestjs/schedule';
import { FinanceModule } from './finance/finance.module';
import { ClubModule } from './club/club.module';
import { ReceiptsModule } from './receipts/receipts.module';
import { MarzModule } from './payments/marz/marz.module';
import { APP_GUARD } from '@nestjs/core';
import { GlobalAuthGuard } from './guards/global-auth.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import { PermissionsSyncService } from './auth/permissionsSync.service';
@Module({
  imports: [
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'uploads'),
      serveRoot: '/uploads/',
      serveStaticOptions: {
        index: false,
        redirect: false,
      },
    }),
    ScheduleModule.forRoot(),
    CompanyModule,
    BranchModule,
    PrismaModule,
    RoleModule,
    EventsModule,
    ClientModule,
    PrescriptionsModule,
    ExhibitionModule,
    BankModule,
    ChequeModule,
    HumanResourceModule,
    AuthModule,
    InventoryModule,
    BranchExpenseModule,
    ProjectsModule,
    PosModule,
    ReportsModule,
    MassagePosModule,
    FarmModule,
    ManufacturingModule,
    MarzModule,
    FinanceModule,
    ClubModule,
    ReceiptsModule,
  ],
  providers: [
    // Every route needs a signed-in user unless marked @Public(),
    // then @RequirePermissions() is checked. Order matters: auth first.
    { provide: APP_GUARD, useClass: GlobalAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    PermissionsSyncService,
  ],
})
export class AppModule {}
