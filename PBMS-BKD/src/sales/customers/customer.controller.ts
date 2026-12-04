import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  CreateClientDto,
  reviewPrescriptionDto,
  UpdateClientDto,
} from 'src/dto/client.dto';
import { ClientService } from './customer.service';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CreateClientAccountDto, DepositDto } from 'src/dto/patientAccount.dto';
import { ClientAccountService } from './customerAccounts.service';
import { CurrentUser, RequirePermissions } from 'src/auth/decorators';
import { PERMISSIONS, type AuthenticatedUser } from 'src/auth/permissions';
import { MAX_FILE_BYTES, MAX_FILES } from 'src/prescriptions/prescription-files';

@Controller('api/clients')
@RequirePermissions(PERMISSIONS.SALES, PERMISSIONS.PRESCRIPTIONS, PERMISSIONS.EXHIBITION)
export class ClientController {
  constructor(
    private readonly clientService: ClientService,
    private readonly clientAccountService: ClientAccountService,
  ) {}

  @Post('create')
  create(@Body() dto: CreateClientDto) {
    return this.clientService.create(dto);
  }

  @Get('fetch-all')
  findAll() {
    return this.clientService.findAll();
  }

  @Get('fetch/:id')
  findOne(@Param('id') id: string) {
    return this.clientService.findOne(Number(id));
  }

  @Get('fetch-purchases/:id')
  findClientPurchases(@Param('id') id: string) {
    return this.clientService.getClientPurchases(Number(id));
  }

  @Put('modify/:id')
  update(@Param('id') id: string, @Body() dto: UpdateClientDto) {
    return this.clientService.update(Number(id), dto);
  }

  @Delete('delete/:id')
  remove(@Param('id') id: string) {
    return this.clientService.remove(Number(id));
  }

  /** Older PBPD builds. The prescriber is the signed-in employee, not a form value. */
  @Post('upload-prescription/:id')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, { storage: memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES } }))
  async uploadClientPrescriptions(
    @Param('id') id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: { notes?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.clientService.uploadPrescriptionImages(Number(id), files, { notes: body?.notes ?? '', prescribedBy: user.id });
  }

  @Get('fetch-prescriptions/:id')
  findClientPrescriptions(@Param('id') id: string) {
    return this.clientService.getPrescriptions(Number(id));
  }

  @Get('fetch-prescription-history/:id')
  findPrescriptionHistory(
    @Param('id') id: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.clientService.prescriptionHistory(
      Number(id),
      startDate,
      endDate,
    );
  }

  @RequirePermissions(PERMISSIONS.PRESCRIPTIONS)
  @Put('review-prescription/:id')
  reviewPrescription(
    @Param('id') id: string,
    @Body() dto: reviewPrescriptionDto,
  ) {
    return this.clientService.reviewPescription(Number(id), dto);
  }

  @Get('fetch-all-prescriptions')
  findAllClientPrescriptions() {
    return this.clientService.allPrescriptionHistory();
  }

  @Post('account/create')
  createAccount(@Body() data: CreateClientAccountDto) {
    return this.clientAccountService.create(data);
  }

  @Get('accounts/all')
  getAllAccounts() {
    return this.clientAccountService.findAll();
  }

  @Patch('account/deactivate/:id')
  deactivateAccount(@Param('id') id: string) {
    return this.clientAccountService.remove(parseInt(id));
  }

  @Patch('account/activate/:id')
  activateAccount(@Param('id') id: string) {
    return this.clientAccountService.activate(parseInt(id));
  }

  @Post('account/deposit')
  accountDeposit(@Body() data: DepositDto) {
    return this.clientAccountService.deposit(data);
  }
}
