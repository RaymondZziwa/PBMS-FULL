import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentStatus } from '@prisma/client';
import {
  CollectCreditPaymentDto,
  CreateSaleDto,
  UpdateSaleDto,
} from 'src/dto/pos.dto';
import { balanceAfter, paymentStatusFor } from '../paymentStatus';
import { PrismaService } from 'src/prisma/prisma.service';
import { randomUUID } from 'crypto';
import { MarzClient, MarzError, toE164 } from 'src/payments/marz/marz.client';
import { MarzLedgerService } from 'src/payments/marz/marz-ledger.service';
import { businessFee } from 'src/payments/marz/fees';
import { nextReceiptNumber, RECEIPT_SERIES } from 'src/receipts/receipt-numbers';

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marz: MarzClient,
    private readonly ledger: MarzLedgerService,
  ) {}

  async create(createSaleDto: CreateSaleDto) {
    const {
      customerId,
      servedBy,
      storeId,
      items,
      paymentMethods,
      notes,
      total,
      totalWithCharges,
      balance,
      phoneNumber,
    } = createSaleDto;

    let usePatientAcc = false;
    let accId = 0;
    const mobileMoneyMethods = paymentMethods?.filter(
      (method) => method.type === 'MTN_MOMO' || method.type === 'AIRTEL_MOMO',
    );

    const hasPatientAccount = paymentMethods?.some(
      (method) => method.type === 'PATIENT_ACCOUNT',
    );

    if (hasPatientAccount) {
      const acc = await this.prisma.patientAccount.findFirst({
        where: {
          clientId: customerId,
        },
      });

      if (!acc)
        return new NotFoundException(
          'This user has no patient account. Try other payment methods',
        );

      accId = acc.id;
      usePatientAcc = true;
    }

    // The status follows what is still owed, not how it was paid. (It used to
    // mark every sale paid partly in cash as "partially paid", even with nothing owed.)
    const finalSaleStatus = paymentStatusFor(total, balance);
    const momoTotal = (mobileMoneyMethods ?? []).reduce((a, m) => a + (Number(m.amount) || 0), 0);
    const isMobileMoneyPayment = momoTotal > 0;

    if (isMobileMoneyPayment) {
      const phone = toE164(phoneNumber);
      if (!phone) throw new BadRequestException({ statusCode: 400, message: 'Enter the customer\'s MTN or Airtel Uganda number', field: 'phoneNumber' });
      if (!this.marz.configured) throw new BadRequestException('Mobile money is not set up on this server (MarzPay keys are missing). Use cash or another method.');

      const inventories = await this.prisma.productInventory.findMany({
        where: {
          storeId,
          OR: items.map((item) => ({
            itemId: item.id,
            unitId: item.unitId,
          })),
        },
      });
      const inventoryMap = new Map(inventories.map((inv) => [`${inv.itemId}-${inv.unitId}`, inv]));
      for (const saleItem of items) {
        const inventory = inventoryMap.get(`${saleItem.id}-${saleItem.unitId}`);
        if (!inventory || inventory.qty < saleItem.quantity) {
          throw new BadRequestException(
            `Insufficient stock for item "${saleItem.name}". Available: ${inventory?.qty ?? 0}, Required: ${saleItem.quantity}`,
          );
        }
      }

      // The customer pays only the mobile money part. The charge (default 4%) is the
      // business's: it is taken off what reaches the sales wallet (payments/marz/fees.ts).
      void totalWithCharges; // older tills still send it; ignored
      const fee = businessFee(momoTotal);
      const charge = fee.total;
      const toCollect = fee.paid;
      const reference = randomUUID();
      const customer = customerId ? await this.prisma.client.findUnique({ where: { id: customerId }, select: { firstName: true, lastName: true } }).catch(() => null) : null;
      const entry = {
        direction: 'IN' as const,
        kind: 'COLLECTION' as const,
        purpose: 'POS_SALE' as const,
        reference,
        amount: toCollect,
        charge,
        phone,
        description: 'POS sale payment',
        counterparty: customer ? `${customer.firstName} ${customer.lastName}` : null,
        initiatedById: servedBy,
      };

      let marz: Awaited<ReturnType<MarzClient['collect']>>;
      try {
        marz = await this.marz.collect({ amount: toCollect, phone, reference, description: 'POS sale payment' });
      } catch (e) {
        const msg = e instanceof MarzError ? e.message : (e as Error).message;
        await this.ledger.record({ ...entry, status: 'FAILED', failureReason: msg.slice(0, 250), settled: true, lastResponse: e instanceof MarzError ? e.body : null });
        throw new BadRequestException(`The mobile money request could not be sent: ${msg}`);
      }

      // Record the sale (not yet completed: stock leaves when the payment succeeds).
      const sale = await this.prisma.$transaction(async (tx) => {
        const createdSale = await tx.sale.create({
          data: {
            receiptNumber: await nextReceiptNumber(tx, RECEIPT_SERIES.POS),
            clientId: customerId,
            servedBy,
            storeId,
            status: finalSaleStatus,
            saleStatus: 'PENDING',
            total,
            balance,
            paymentMethods: JSON.parse(JSON.stringify(paymentMethods)),
            notes,
            items: JSON.parse(JSON.stringify(items)),
          },
          include: { client: true, store: true, employee: true },
        });

        const salePayments = await Promise.all(
          paymentMethods.map((method) =>
            tx.salePayments.create({
              data: {
                saleId: createdSale.id,
                amount: method.amount,
                paymentMethod: method.type,
                referenceId: mobileMoneyMethods.some((m) => m.type === method.type) ? reference : '',
                notes,
                cashierId: servedBy,
              },
            }),
          ),
        );

        const momoPayment = salePayments.find((p) => ['MTN_MOMO', 'AIRTEL_MOMO'].includes(p.paymentMethod));
        if (momoPayment) {
          await tx.salePaymentTransactionHistory.create({
            data: {
              salePaymentId: momoPayment.id,
              transaction_uuid: marz.uuid ?? reference,
              transaction_reference: reference,
              amount: toCollect,
              amount_formatted: String(toCollect),
              currency: 'UGX',
              payment_method: momoPayment.paymentMethod,
              provider: marz.provider,
              phone_number: phone,
              status: 'PENDING',
              description: 'Mobile money collection initiated',
              notes: 'Mobile money collection initiated',
              cashierId: servedBy,
              transaction_initiated_at: new Date(),
            },
          });
        }
        return createdSale;
      });

      await this.ledger.record({ ...entry, marzId: marz.uuid, provider: marz.provider, status: marz.status, saleId: sale.id, lastResponse: marz.raw });

      return {
        message: 'Mobile money request sent. The sale completes when the customer approves it on their phone.',
        data: { sale, receiptNumber: sale.receiptNumber, transaction: { reference, uuid: marz.uuid, status: marz.status } },
        status: 200,
      };
    } else {
      return this.prisma.$transaction(async (tx) => {
        // 1️⃣ Fetch inventory matching itemId + unitId in this store
        const inventories = await tx.productInventory.findMany({
          where: {
            storeId,
            OR: items.map((item) => ({
              itemId: item.id,
              unitId: item.unitId,
            })),
          },
        });

        // Build lookup map: "itemId-unitId" → inventory
        const inventoryMap = new Map(
          inventories.map((inv) => [`${inv.itemId}-${inv.unitId}`, inv]),
        );

        // 2️⃣ Check stock availability
        for (const saleItem of items) {
          const key = `${saleItem.id}-${saleItem.unitId}`;
          const inventory = inventoryMap.get(key);

          if (!inventory || inventory.qty < saleItem.quantity) {
            throw new BadRequestException(
              `Insufficient stock for item "${saleItem.name}". Available: ${inventory?.qty ?? 0}, Required: ${saleItem.quantity}`,
            );
          }
        }

        // 3️⃣ Reduce inventory quantities
        for (const saleItem of items) {
          const key = `${saleItem.id}-${saleItem.unitId}`;
          const inventory = inventoryMap.get(key);

          if (!inventory) {
            throw new BadRequestException(
              `Inventory record not found for item "${saleItem.name}"`,
            );
          }

          await tx.productInventory.update({
            where: { id: inventory.id },
            data: {
              qty: inventory.qty - saleItem.quantity,
            },
          });
        }

        // 4️⃣ Create sale record
        const sale = await tx.sale.create({
          data: {
            receiptNumber: await nextReceiptNumber(tx, RECEIPT_SERIES.POS),
            clientId: customerId,
            servedBy,
            storeId,
            status: finalSaleStatus,
            saleStatus: 'SUCCESSFUL',
            total,
            balance,
            paymentMethods: JSON.parse(JSON.stringify(paymentMethods)),
            notes,
            items: JSON.parse(JSON.stringify(items)),
          },
          include: {
            client: true,
            store: true,
            employee: true,
          },
        });

        // 5️⃣ Create payment records
        if (paymentMethods && paymentMethods.length > 0) {
          await Promise.all(
            paymentMethods.map((method) =>
              tx.salePayments.create({
                data: {
                  saleId: sale.id,
                  amount: method.amount,
                  paymentMethod: method.type,
                  referenceId: '',
                  notes,
                  cashierId: servedBy,
                },
              }),
            ),
          );
        }

        if (usePatientAcc && sale) {
          await tx.patientAccount.update({
            where: {
              id: accId,
            },
            data: {
              balance: {
                decrement: Number(total),
              },
            },
          });

          await tx.patientAccountTransaction.create({
            data: {
              accountId: accId,
              type: 'PURCHASE_PAYMENT',
              amount: total,
              saleId: sale.id,
            },
          });
        }
        return {
          message: 'Sale created successfully',
          data: sale,
          status: 200,
        };
      });
    }
  }

  async findAll() {
    return this.prisma.sale.findMany({
      include: {
        client: true,
        store: true,
        employee: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  async findCreditSales(id: number) {
    const sales = await this.prisma.sale.findMany({
      where: {
        balance: {
          gt: 0,
        },
        storeId: id,
        status: {
          in: ['PARTIALLY_PAID', 'UNPAID'],
        },
      },
      include: {
        client: true,
        store: true,
        employee: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return {
      message: 'Credit sales retrieved successfully',
      data: sales,
      status: 200,
    };
  }

  /** A sale by its receipt number (RCP-2026-000123), for reprints and look-ups. */
  async findByReceipt(receiptNumber: string) {
    const sale = await this.prisma.sale.findUnique({
      where: { receiptNumber: receiptNumber.trim().toUpperCase() },
      include: { client: true, store: true, employee: { select: { id: true, firstName: true, lastName: true } }, SalePayments: true },
    });
    if (!sale) throw new NotFoundException(`No sale has receipt number ${receiptNumber}`);
    return { status: 200, data: sale, message: 'Sale found' };
  }

  async findOne(id: number) {
    const sale = await this.prisma.sale.findUnique({
      where: { id },
      include: {
        client: true,
        store: true,
        employee: true,
      },
    });

    if (!sale) {
      throw new NotFoundException(`Sale with ID ${id} not found`);
    }

    return sale;
  }

  async update(id: number, updateSaleDto: UpdateSaleDto) {
    // 1️⃣ Check if sale exists
    const existingSale = await this.prisma.sale.findUnique({
      where: { id },
    });

    if (!existingSale) {
      throw new NotFoundException(`Sale with ID ${id} not found`);
    }

    // 2️⃣ Optional: Validate SaleStatus if provided
    if (
      updateSaleDto.status &&
      !Object.values(PaymentStatus).includes(updateSaleDto.status)
    ) {
      throw new Error(`Invalid sale status: ${updateSaleDto.status}`);
    }

    // 3️⃣ Update the sale
    const updatedSale = await this.prisma.sale.update({
      where: { id },
      data: updateSaleDto,
      include: {
        client: true,
        store: true,
        employee: true,
      },
    });

    // 4️⃣ Return formatted response
    return {
      message: 'Sale updated successfully',
      data: updatedSale,
    };
  }

  async collectCreditPayment(dto: CollectCreditPaymentDto) {
    const sale = await this.findOne(dto.saleId);
    if (!sale) throw new NotFoundException('Sale not found');

    if (Number(sale.balance) <= 0)
      throw new BadRequestException('Sale is already fully paid');

    if (dto.amountPaid > Number(sale.balance))
      throw new BadRequestException(
        'Payment amount exceeds outstanding balance',
      );

    // Update sale balance and status
    const newBalance = balanceAfter(sale.balance, dto.amountPaid);
    const newStatus = paymentStatusFor(sale.total, newBalance);

    const updatedSale = await this.prisma.sale.update({
      where: { id: dto.saleId },
      data: {
        balance: newBalance,
        status: newStatus,
      },
    });

    // Record the payment
    await Promise.all(
      dto.paymentMethods.map((method) =>
        this.prisma.salePayments.create({
          data: {
            saleId: dto.saleId,
            amount: method.amount, // individual amount per method
            paymentMethod: method.type, // individual payment type
            referenceId: dto.referenceId ? String(dto.referenceId) : null,
            notes: dto.notes,
            cashierId: dto.servedBy,
          },
        }),
      ),
    );

    return {
      message: 'Payment collected successfully',
      data: updatedSale,
    };
  }

  async remove(id: number) {
    const existing = await this.prisma.sale.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Sale with ID ${id} not found`);

    await this.prisma.sale.delete({ where: { id } });

    return { message: 'Sale deleted successfully' };
  }

  private async processPaymentGatewaySimulation(
    amount: number,
    paymentType: string,
    metadata?: any,
  ): Promise<{ success: boolean; transactionId?: string; message: string }> {
    // TODO: Integrate with actual payment gateway (Stripe, PayPal, Mobile Money, etc.)
    // This is where you'll call the payment gateway API for POS sales

    // Simulate payment processing delay
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Simulate payment success (90% success rate for demo)
    const isSuccess = Math.random() > 0.1;

    if (isSuccess) {
      return {
        success: true,
        transactionId: `pos_sale_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        message: 'Payment processed successfully',
      };
    } else {
      return {
        success: false,
        message:
          'Payment gateway simulation failed - insufficient funds or declined',
      };
    }
  }
}
