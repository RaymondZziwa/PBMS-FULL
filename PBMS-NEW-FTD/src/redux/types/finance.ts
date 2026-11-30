export interface IChannel {
  id: number;
  type: 'BANK_TRANSFER' | 'MOBILE_MONEY';
  name: string;
  phoneNumber: string | null;
  bank: string | null;
  accountNumber: string | null;
  isVerified: boolean;
  /** Payouts that used this channel (it can't be deleted once used). */
  _count?: { WithdrawHistory: number; TransactionHistory: number };
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface ISupportedBanks {
  code?: string;
  name: string;
  aliases?: string[];
}

export interface IWallet {
  id: number;
  name: string;
  purpose?: string | null;
  /** Decimal from the API (may arrive as text). */
  balance: number | string;
  createdAt: string;
  isForSales: boolean;
  isForTickets: boolean;
  isForClub?: boolean;
  canBeDeleted: boolean;
  updatedAt: string;
}

export type MarzStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type MarzPurpose = 'POS_SALE' | 'CLUB_REGISTRATION' | 'CLUB_ORDER' | 'WITHDRAWAL' | 'SEND_MONEY' | 'CLUB_PAYOUT' | 'BILL_PAYMENT';

/** One MarzPay transaction (money in or out), from Finance → Transactions. */
export interface IMarzTransaction {
  id: number;
  direction: 'IN' | 'OUT';
  kind: 'COLLECTION' | 'SEND_MONEY' | 'BANK_TRANSFER' | 'BILL_PAYMENT';
  purpose: MarzPurpose;
  reference: string;
  marzId: string | null;
  providerTransactionId: string | null;
  amount: number;
  charge: number | null;
  currency: string;
  status: MarzStatus;
  phone: string | null;
  provider: string | null;
  bankName: string | null;
  accountNumber: string | null;
  accountName: string | null;
  description: string | null;
  counterparty: string | null;
  failureReason: string | null;
  walletId: number | null;
  channelId: number | null;
  saleId: number | null;
  clubPaymentId: number | null;
  initiatedBy: string | null;
  settled: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastResponse?: unknown;
  callbackPayload?: unknown;
}

/** @deprecated the old POS-only transaction list; use IMarzTransaction. */
export interface ITransaction {
  id: number;
  salePaymentId: number;
  transaction_uuid: string;
  transaction_reference: string;
  provider_transaction_id?: string;
  amount: string | number;
  currency: string;
  payment_method: string;
  provider: string;
  phone_number: string;
  status: 'COMPLETED' | 'FAILED' | 'PENDING' | 'PROCESSING';
  description: string;
  cashierId: number;
  created_at: string;
  updated_at: string;
  employee: { id: number; firstName: string; lastName: string };
}

export interface IClientAccount {
  id: number;
  clientId: number;
  balance: number;
  created_at: string;
  updated_at: string;
}
