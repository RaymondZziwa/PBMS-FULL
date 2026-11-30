import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChannelType } from '@prisma/client';
import { randomInt } from 'crypto';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from 'src/prisma/prisma.service';
import { MarzClient, MarzError, toE164 } from 'src/payments/marz/marz.client';

const bad = (field: string, message: string) =>
  new BadRequestException({ statusCode: 400, message, field });
const text = (v: unknown, max = 120) => {
  const s = String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return s ? s.slice(0, max) : null;
};

const USAGE = {
  _count: { select: { WithdrawHistory: true, TransactionHistory: true } },
} as const;

/**
 * Where wallets can pay out to: company bank accounts and mobile money numbers.
 * A channel must be verified before money can be sent to it (bank accounts with
 * MarzPay, phone numbers with an SMS code). Changing the number un-verifies it.
 */
@Injectable()
export class ChannelService {
  private readonly logger = new Logger('WithdrawChannels');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly http: HttpService,
    private readonly marz: MarzClient,
  ) {}

  private read(body: Record<string, unknown>) {
    const type: ChannelType | null =
      body.type === 'MOBILE_MONEY'
        ? ChannelType.MOBILE_MONEY
        : body.type === 'BANK_TRANSFER'
          ? ChannelType.BANK_TRANSFER
          : null;
    if (!type) throw bad('type', 'Choose bank account or mobile money');
    const name = text(body.name, 160);
    if (!name)
      throw bad(
        'name',
        type === 'BANK_TRANSFER'
          ? 'Enter the account name'
          : 'Enter the name on the number',
      );
    if (type === 'MOBILE_MONEY') {
      const phone = toE164(body.phoneNumber);
      if (!phone)
        throw bad('phoneNumber', 'Enter an MTN or Airtel Uganda number');
      return {
        type,
        name,
        phoneNumber: phone,
        bank: null,
        accountNumber: null,
      };
    }
    const bank = text(body.bank, 120);
    const accountNumber = String(body.accountNumber ?? '').replace(/\s+/g, '');
    if (!bank) throw bad('bank', 'Choose the bank');
    if (!/^[0-9A-Za-z-]{5,30}$/.test(accountNumber))
      throw bad('accountNumber', 'Enter the account number (digits only)');
    return { type, name, phoneNumber: null, bank, accountNumber };
  }

  private async clash(
    data: {
      type: string;
      phoneNumber: string | null;
      bank: string | null;
      accountNumber: string | null;
    },
    id?: number,
  ) {
    const found = await this.prisma.withdrawChannel.findFirst({
      where: {
        ...(id ? { NOT: { id } } : {}),
        ...(data.type === 'MOBILE_MONEY'
          ? { phoneNumber: data.phoneNumber }
          : { bank: data.bank, accountNumber: data.accountNumber }),
      },
      select: { name: true },
    });
    if (found)
      throw new ConflictException({
        statusCode: 409,
        message: `This is already saved as ${found.name}`,
        field: data.type === 'MOBILE_MONEY' ? 'phoneNumber' : 'accountNumber',
      });
  }

  async create(body: Record<string, unknown>) {
    const data = this.read(body);
    await this.clash(data);
    const channel = await this.prisma.withdrawChannel.create({
      data,
      include: USAGE,
    });
    return {
      status: 201,
      data: channel,
      message: `${channel.name} added. Verify it before sending money to it.`,
    };
  }

  async findAll() {
    const channels = await this.prisma.withdrawChannel.findMany({
      include: USAGE,
      orderBy: { createdAt: 'desc' },
    });
    return {
      status: 200,
      data: channels,
      message: 'Channels fetched successfully',
    };
  }

  async update(id: number, body: Record<string, unknown>) {
    const existing = await this.prisma.withdrawChannel.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Channel not found');
    const data = this.read({ ...existing, ...body });
    await this.clash(data, id);
    const moved =
      data.type !== existing.type ||
      data.phoneNumber !== existing.phoneNumber ||
      data.bank !== existing.bank ||
      data.accountNumber !== existing.accountNumber;
    const channel = await this.prisma.withdrawChannel.update({
      where: { id },
      data: { ...data, ...(moved ? { isVerified: false } : {}) },
      include: USAGE,
    });
    return {
      status: 200,
      data: channel,
      message: moved
        ? 'Saved. The details changed, so verify the channel again.'
        : 'Channel saved',
    };
  }

  /** Channels with payouts can't be deleted (they're part of the money trail). */
  async remove(id: number) {
    const channel = await this.prisma.withdrawChannel.findUnique({
      where: { id },
      include: USAGE,
    });
    if (!channel) throw new NotFoundException('Channel not found');
    const payouts = await this.prisma.clubPayout.count({
      where: { channelId: id },
    });
    if (
      channel._count.WithdrawHistory ||
      channel._count.TransactionHistory ||
      payouts
    ) {
      throw new ConflictException(
        `${channel.name} has received payouts, so it can't be deleted`,
      );
    }
    await this.prisma.withdrawChannel.delete({ where: { id } });
    return { status: 200, data: { id }, message: `${channel.name} deleted` };
  }

  async getSupportedBanks() {
    try {
      const res = await this.marz.banks();
      const list = res?.data?.banks ?? res?.data ?? res?.banks ?? res;
      return {
        status: 200,
        data: Array.isArray(list) ? list : [],
        message: 'Supported banks',
      };
    } catch (e) {
      throw new ServiceUnavailableException(
        e instanceof MarzError ? e.message : 'Could not load the list of banks',
      );
    }
  }

  // ── Mobile money: SMS code ───────────────────────────────

  async sendMobileMoneyVerificationCode(id: number) {
    const channel = await this.prisma.withdrawChannel.findUnique({
      where: { id },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    if (channel.type !== 'MOBILE_MONEY' || !channel.phoneNumber)
      throw new BadRequestException('This is not a mobile money channel');
    const smsUrl = this.config.get<string>('SMS_URL');
    const smsSecret = this.config.get<string>('SMS_SECRET');
    if (!smsUrl || !smsSecret)
      throw new ServiceUnavailableException(
        'SMS is not set up on this server (SMS_URL / SMS_SECRET).',
      );

    const recent = await this.prisma.channelVerificationCode.count({
      where: {
        channelId: id,
        createdAt: { gt: new Date(Date.now() - 60_000) },
      },
    });
    if (recent)
      throw new ConflictException(
        'A code was sent less than a minute ago. Wait a moment before asking again.',
      );

    const code = String(randomInt(100000, 1000000));
    try {
      await firstValueFrom(
        this.http.post(
          `${smsUrl.replace(/\/$/, '')}/sms/send`,
          {
            recipients: channel.phoneNumber,
            message: `PBMS verification code: ${code}. It expires in 10 minutes.`,
          },
          {
            headers: {
              'api-key': smsSecret,
              'Content-Type': 'application/json',
            },
            timeout: 20_000,
          },
        ),
      );
    } catch (e) {
      this.logger.warn(
        `SMS to ${channel.phoneNumber} failed: ${(e as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'The SMS could not be sent. Try again shortly.',
      );
    }
    await this.prisma.channelVerificationCode.deleteMany({
      where: { channelId: id },
    });
    await this.prisma.channelVerificationCode.create({
      data: {
        channelId: id,
        code,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    return {
      status: 200,
      data: null,
      message: `Code sent to ${channel.phoneNumber}`,
    };
  }

  async validateMobileMoneyVerificationCode(
    channelId: number,
    codeRaw: unknown,
  ) {
    const code = String(codeRaw ?? '').trim();
    if (!/^\d{6}$/.test(code)) throw bad('code', 'Enter the 6-digit code');
    const record = await this.prisma.channelVerificationCode.findFirst({
      where: { channelId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!record) throw bad('code', 'The code has expired. Send a new one.');
    if (record.code !== code) throw bad('code', "That code doesn't match");
    await this.prisma.channelVerificationCode.deleteMany({
      where: { channelId },
    });
    const channel = await this.prisma.withdrawChannel.update({
      where: { id: channelId },
      data: { isVerified: true },
      include: USAGE,
    });
    return {
      status: 200,
      data: channel,
      message: `${channel.name} is verified`,
    };
  }

  // ── Bank account: MarzPay check ──────────────────────────

  async validateBankAccountDetails(idRaw: string) {
    const id = Number(idRaw);
    const channel = await this.prisma.withdrawChannel.findUnique({
      where: { id },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    if (
      channel.type !== 'BANK_TRANSFER' ||
      !channel.bank ||
      !channel.accountNumber
    )
      throw new BadRequestException('This is not a bank account channel');
    let res: any;
    try {
      res = await this.marz.validateBankAccount(
        channel.bank,
        channel.accountNumber,
      );
    } catch (e) {
      const msg = e instanceof MarzError ? e.message : (e as Error).message;
      throw new BadRequestException(
        `The bank account could not be verified: ${msg}`,
      );
    }
    const d = res?.data ?? {};
    const valid =
      d.valid === true ||
      d.is_valid === true ||
      d.isValid === true ||
      d.verified === true ||
      (String(res?.status).toLowerCase() === 'success' &&
        d.valid !== false &&
        d.is_valid !== false);
    if (!valid)
      throw new BadRequestException(
        res?.message || 'The bank says these account details are not valid',
      );
    const accountName = text(
      d.account_name ?? d.accountName ?? d.account?.name,
      160,
    );
    const updated = await this.prisma.withdrawChannel.update({
      where: { id },
      data: { isVerified: true, ...(accountName ? { name: accountName } : {}) },
      include: USAGE,
    });
    return {
      status: 200,
      data: updated,
      message: accountName
        ? `Verified: ${accountName}`
        : 'Bank account verified',
    };
  }
}
