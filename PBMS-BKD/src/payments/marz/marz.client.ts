import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/**
 * Thin, typed wrapper over the MarzPay API (https://wallet.wearemarz.com/documentation).
 *
 * .env:
 *   MARZ_AUTH_HEADER     base64("api_key:api_secret"), sent as "Authorization: Basic …"  (required)
 *   MARZ_API_BASE        default https://wallet.wearemarz.com/api/v1
 *   MARZ_CALLBACK_URL    public HTTPS URL of POST /api/payments/marzpay/callback
 *   MARZ_WALLET_SRC      bank transfers are paid from this MarzPay wallet: main (default) or card
 * Older per-endpoint variables (MARZ_COLLECTION_BASE_URL, MARZ_TRANSFER_BASE_URL,
 * MARZ_MOMO_PAYMENT_URL, MARZ_SUPPORTED_BANKS_URL, MARZ_GET_VALIDATE_BANK_ACCOUNT_URL)
 * still work and win over MARZ_API_BASE when set.
 */

export type MarzStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export class MarzError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly httpStatus: number | null,
    readonly body: unknown,
  ) {
    super(message);
  }
}

const FRIENDLY: Record<string, string> = {
  INSUFFICIENT_BALANCE: 'The MarzPay account does not have enough money for this.',
  INVALID_PHONE_NUMBER: 'MarzPay did not accept this phone number.',
  SERVICE_NOT_SUBSCRIBED: 'This MarzPay service is not switched on for the account.',
  SERVICE_NOT_AVAILABLE: 'MarzPay is not offering this service right now.',
  ACCOUNT_FROZEN: 'The MarzPay account is frozen. Contact MarzPay.',
  UNAUTHORIZED: 'MarzPay rejected the API keys. Check MARZ_AUTH_HEADER.',
  FORBIDDEN: "MarzPay refused the request. The server's IP address may need to be whitelisted in MarzPay.",
  PENDING_WITHDRAWAL_EXISTS: 'Another mobile money payout is still in progress. Try again in a minute.',
  DUPLICATE_REFERENCE: 'This payment was already sent to MarzPay.',
};

/** completed / success → COMPLETED, failed → FAILED, … (MarzPay uses lower case and some aliases). */
export const normaliseStatus = (raw: unknown): MarzStatus | null => {
  const s = String(raw ?? '').toLowerCase().trim();
  if (['completed', 'success', 'successful', 'succeeded', 'paid'].includes(s)) return 'COMPLETED';
  if (['failed', 'failure', 'rejected', 'declined', 'error', 'expired'].includes(s)) return 'FAILED';
  if (['cancelled', 'canceled'].includes(s)) return 'CANCELLED';
  if (['processing', 'in_progress'].includes(s)) return 'PROCESSING';
  if (['pending', 'sandbox', 'initiated', 'queued'].includes(s)) return 'PENDING';
  return null;
};

export const isFinal = (s: MarzStatus | null | undefined) => s === 'COMPLETED' || s === 'FAILED' || s === 'CANCELLED';

/** Any Ugandan number → +2567XXXXXXXX (what MarzPay expects). Null if it isn't one. */
export const toE164 = (input: unknown): string | null => {
  let d = String(input ?? '').replace(/[^\d]/g, '');
  if (d.startsWith('256')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^7\d{8}$/.test(d) ? `+256${d}` : null;
};

const raw = (m: unknown): number | null => {
  if (m == null) return null;
  if (typeof m === 'number' || typeof m === 'string') return Number(m);
  const o = m as { raw?: unknown; total?: unknown };
  const v = o.raw ?? o.total;
  return v == null ? null : Number(v);
};

@Injectable()
export class MarzClient {
  private readonly logger = new Logger('MarzPay');

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  private env(key: string) {
    return this.config.get<string>(key) ?? process.env[key];
  }

  get configured() {
    return !!this.env('MARZ_AUTH_HEADER');
  }

  private get base() {
    const explicit = this.env('MARZ_API_BASE');
    if (explicit) return explicit.replace(/\/$/, '');
    const legacy = this.env('MARZ_COLLECTION_BASE_URL');
    if (legacy) return legacy.replace(/\/collect-money\/?$/, '').replace(/\/$/, '');
    return 'https://wallet.wearemarz.com/api/v1';
  }

  private url(path: string, legacyKey?: string) {
    return (legacyKey && this.env(legacyKey)) || `${this.base}${path}`;
  }

  get callbackUrl() {
    return this.env('MARZ_CALLBACK_URL') || undefined;
  }

  private async call<T = any>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    if (!this.configured) throw new MarzError('MarzPay is not set up on this server (MARZ_AUTH_HEADER is missing).', 'NOT_CONFIGURED', null, null);
    try {
      const res = await firstValueFrom(
        this.http.request<T>({
          method,
          url,
          data: body,
          timeout: 25_000,
          headers: { Authorization: `Basic ${this.env('MARZ_AUTH_HEADER')}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        }),
      );
      return res.data;
    } catch (e) {
      const err = e as { response?: { status?: number; data?: any }; message?: string; code?: string };
      const data = err.response?.data;
      const code: string | null = data?.error_code ?? null;
      const detail = data?.errors ? Object.values(data.errors).flat().filter(Boolean).join(' ') : '';
      const message =
        (code && FRIENDLY[code]) ||
        [data?.message, detail].filter(Boolean).join(' ') ||
        (err.code === 'ECONNABORTED' ? 'MarzPay took too long to answer.' : `Could not reach MarzPay (${err.message ?? 'network error'}).`);
      this.logger.warn(`${method} ${url} failed: ${err.response?.status ?? err.code ?? ''} ${JSON.stringify(data ?? err.message).slice(0, 500)}`);
      throw new MarzError(message, code, err.response?.status ?? null, data ?? null);
    }
  }

  // ── Collections (customer pays us) ──────────────────────

  async collect(p: { amount: number; phone: string; reference: string; description?: string; callbackUrl?: string }) {
    const res = await this.call('POST', this.url('/collect-money', 'MARZ_COLLECTION_BASE_URL'), {
      amount: Math.round(p.amount),
      phone_number: p.phone,
      country: 'UG',
      reference: p.reference,
      description: p.description?.slice(0, 255),
      ...((p.callbackUrl ?? this.callbackUrl) ? { callback_url: p.callbackUrl ?? this.callbackUrl } : {}),
    });
    const t = res?.data?.transaction ?? {};
    return { uuid: (t.uuid as string) ?? null, status: normaliseStatus(t.status) ?? 'PROCESSING', provider: res?.data?.collection?.provider ?? null, raw: res };
  }

  async collectionStatus(uuid: string) {
    const res = await this.call('GET', `${this.base}/collect-money/${encodeURIComponent(uuid)}`);
    // MarzPay doesn't document this response; read the status wherever it is.
    const d = res?.data ?? {};
    const t = d.transaction ?? d;
    const status = normaliseStatus(t.status) ?? normaliseStatus(d.collection?.status) ?? normaliseStatus(d.status);
    return { status, providerTransactionId: d.collection?.provider_transaction_id ?? t.provider_transaction_id ?? null, amount: raw(d.collection?.amount ?? t.amount), raw: res };
  }

  // ── Send money (we pay a phone) ─────────────────────────

  async sendMoney(p: { amount: number; phone: string; reference: string; description?: string; callbackUrl?: string }) {
    const res = await this.call('POST', this.url('/send-money', 'MARZ_MOMO_PAYMENT_URL'), {
      amount: Math.round(p.amount),
      phone_number: p.phone,
      country: 'UG',
      reference: p.reference,
      description: p.description?.slice(0, 255),
      ...((p.callbackUrl ?? this.callbackUrl) ? { callback_url: p.callbackUrl ?? this.callbackUrl } : {}),
    });
    const t = res?.data?.transaction ?? {};
    const w = res?.data?.withdrawal ?? res?.data?.disbursement ?? {};
    return { uuid: (t.uuid as string) ?? null, status: normaliseStatus(t.status) ?? 'PENDING', charge: raw(w.charge), raw: res };
  }

  async sendMoneyStatus(uuid: string) {
    const res = await this.call('GET', `${this.base}/send-money/${encodeURIComponent(uuid)}`);
    const t = res?.data?.transaction ?? res?.data ?? {};
    return { status: normaliseStatus(t.status), providerTransactionId: (res?.data?.disbursement ?? res?.data?.withdrawal)?.provider_transaction_id ?? null, raw: res };
  }

  // ── Bank transfers ──────────────────────────────────────

  async bankTransfer(p: { amount: number; description: string; bankName: string; accountNumber: string; accountName: string; branch?: string | null }) {
    const res = await this.call('POST', this.url('/bank-transfer', 'MARZ_TRANSFER_BASE_URL'), {
      amount: Math.round(p.amount),
      description: p.description.slice(0, 255),
      bank_name: p.bankName,
      bank_account_number: p.accountNumber,
      bank_account_name: p.accountName,
      ...(p.branch ? { bank_branch: p.branch } : {}),
      wallet_source: this.env('MARZ_WALLET_SRC') || 'main',
      ...(this.callbackUrl ? { callback_url: this.callbackUrl } : {}),
    });
    const b = res?.data?.bank_transfer ?? res?.data ?? {};
    const reference = (b.reference as string) ?? null;
    if (!reference) throw new MarzError('MarzPay accepted the transfer but returned no reference.', null, null, res);
    return { reference, uuid: (b.transaction_uuid as string) ?? null, status: normaliseStatus(b.status) ?? 'PROCESSING', charge: raw(b.charge_amount), raw: res };
  }

  async bankTransferStatus(reference: string) {
    const res = await this.call('GET', `${this.base}/bank-transfer/${encodeURIComponent(reference)}`);
    const b = res?.data?.bank_transfer ?? res?.data?.bank_transfer_request ?? res?.data ?? {};
    return { status: normaliseStatus(b.status), raw: res };
  }

  async banks() {
    return this.call('GET', this.url('/bank-transfer/banks', 'MARZ_SUPPORTED_BANKS_URL'));
  }

  async validateBankAccount(bankName: string, accountNumber: string) {
    return this.call('POST', this.url('/bank-transfer/validate', 'MARZ_GET_VALIDATE_BANK_ACCOUNT_URL'), { bank_name: bankName, account_number: accountNumber });
  }

  // ── Bill payments (electricity, water) ──────────────────

  async payBill(p: { utilityCode: string; meterNumber: string; area?: string | null; amount: number; phone: string; reference: string; customerName?: string | null }) {
    const res = await this.call('POST', `${this.base}/bill-payment`, {
      reference: p.reference,
      utility_code: p.utilityCode,
      meter_number: p.meterNumber,
      ...(p.area ? { area: p.area } : {}),
      amount: Math.round(p.amount),
      phone_number: p.phone,
      ...(p.customerName ? { customer_name: p.customerName } : {}),
      ...(this.callbackUrl ? { callback_url: this.callbackUrl } : {}),
    });
    const t = res?.data?.transaction ?? {};
    const b = res?.data?.bill_payment ?? {};
    return { reference: (t.reference as string) ?? p.reference, uuid: (t.uuid as string) ?? null, status: normaliseStatus(t.status) ?? 'PENDING', charge: raw(b.charge), raw: res };
  }

  async billStatus(reference: string) {
    const res = await this.call('GET', `${this.base}/bill-payment/${encodeURIComponent(reference)}`);
    const t = res?.data?.transaction ?? res?.data ?? {};
    return { status: normaliseStatus(t.status), providerTransactionId: res?.data?.bill_payment?.provider_reference ?? null, raw: res };
  }

  // ── Account ─────────────────────────────────────────────

  async balance() {
    const res = await this.call('GET', `${this.base}/balance`);
    const a = res?.data?.account ?? {};
    return {
      available: raw(a.available_balance),
      card: raw(a.card_balance),
      total: raw(a.total_balance),
      limits: a.limits ?? null,
    };
  }
}
