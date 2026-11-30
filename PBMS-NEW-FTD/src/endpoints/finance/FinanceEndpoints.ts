export const ChannelEndpoints = {
  createChannel: "/api/channels/create",
  listChannels: "/api/channels/all",
  updateChannel: (id: string | number) => `/api/channels/modify/${id}`,
  deleteChannel: (id: string | number) => `/api/channels/delete/${id}`,
  getSupportedBanks: "/api/channels/supported-banks",
  requestMobileVerificationCode: (id: string | number) => `/api/channels/${id}/mobile-money/send-code`,
  verifyMobileMoney: (id: string | number) => `/api/channels/${id}/mobile-money/verify`,
  verifyBankTransfer: (id: string | number) => `/api/channels/bank-account/validation/${id}`,
};

export const WalletEndpoints = {
  createWallet: "/api/wallets/create",
  listWallets: "/api/wallets/all",
  updateWallet: (id: string | number) => `/api/wallets/modify/${id}`,
  deleteWallet: (id: string | number) => `/api/wallets/delete/${id}`,
  toggleWalletIsForSales: (id: string | number) => `/api/wallets/toggle/${id}`,
  toggleWalletIsForTickets: (id: string | number) => `/api/wallets/toggle-for-ticket-sales/${id}`,
};

export const TransactionEndpoints = {
  listTransactions: "/api/transactions/all",
  details: (id: string | number) => `/api/transactions/details/${id}`,
  refresh: (id: string | number) => `/api/transactions/${id}/refresh`,
  marzBalance: "/api/transactions/marz-balance",
  withdrawFromWallet: "/api/transactions/withdraw",
  sendMoney: "/api/transactions/send-mobile-money",
  payBill: "/api/transactions/pay-bill",
  checkBankTransferStatus: (reference: string) => `/api/transactions/bank-transfer-status/${reference}`,
  paymentStatus: (reference: string) => `/api/transactions/payment-status/${reference}`,
};
