-- One ledger for every MarzPay transaction (Finance → Transactions).
CREATE TABLE `marz_transactions` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `direction` VARCHAR(3) NOT NULL,
  `kind` VARCHAR(20) NOT NULL,
  `purpose` VARCHAR(30) NOT NULL,
  `reference` VARCHAR(64) NOT NULL,
  `marzId` VARCHAR(120) NULL,
  `providerTransactionId` VARCHAR(120) NULL,
  `amount` DECIMAL(12, 2) NOT NULL,
  `charge` DECIMAL(12, 2) NULL,
  `currency` VARCHAR(5) NOT NULL DEFAULT 'UGX',
  `status` ENUM('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
  `phone` VARCHAR(20) NULL,
  `provider` VARCHAR(30) NULL,
  `bankName` VARCHAR(120) NULL,
  `accountNumber` VARCHAR(60) NULL,
  `accountName` VARCHAR(160) NULL,
  `description` VARCHAR(255) NULL,
  `counterparty` VARCHAR(200) NULL,
  `failureReason` VARCHAR(255) NULL,
  `walletId` INTEGER NULL,
  `channelId` INTEGER NULL,
  `saleId` INTEGER NULL,
  `clubPaymentId` INTEGER NULL,
  `withdrawHistoryId` INTEGER NULL,
  `initiatedById` INTEGER NULL,
  `settled` BOOLEAN NOT NULL DEFAULT false,
  `lastResponse` JSON NULL,
  `callbackPayload` JSON NULL,
  `completedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `marz_transactions_reference_key`(`reference`),
  UNIQUE INDEX `marz_transactions_marzId_key`(`marzId`),
  INDEX `marz_transactions_status_createdAt_idx`(`status`, `createdAt`),
  INDEX `marz_transactions_purpose_createdAt_idx`(`purpose`, `createdAt`),
  INDEX `marz_transactions_direction_createdAt_idx`(`direction`, `createdAt`),
  INDEX `marz_transactions_saleId_idx`(`saleId`),
  INDEX `marz_transactions_createdAt_idx`(`createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Bring in the history that already exists, so nothing goes missing.

-- POS mobile money collections
INSERT IGNORE INTO `marz_transactions`
  (`direction`, `kind`, `purpose`, `reference`, `marzId`, `providerTransactionId`, `amount`, `currency`, `status`, `phone`, `provider`, `description`, `saleId`, `initiatedById`, `settled`, `completedAt`, `createdAt`, `updatedAt`)
SELECT 'IN', 'COLLECTION', 'POS_SALE', h.`transaction_reference`, h.`transaction_uuid`, h.`provider_transaction_id`, h.`amount`, h.`currency`,
       h.`status`, h.`phone_number`, h.`provider`, COALESCE(h.`description`, 'POS sale'), sp.`saleId`, h.`cashierId`,
       h.`status` <> 'PENDING', h.`transaction_completed_at`, h.`created_at`, h.`updated_at`
FROM `sale_payment_transaction_history` h
LEFT JOIN `salesPayments` sp ON sp.`id` = h.`salePaymentId`;

-- Withdrawals to bank
INSERT IGNORE INTO `marz_transactions`
  (`direction`, `kind`, `purpose`, `reference`, `marzId`, `amount`, `status`, `bankName`, `accountNumber`, `accountName`, `description`, `walletId`, `channelId`, `withdrawHistoryId`, `settled`, `completedAt`, `createdAt`, `updatedAt`)
SELECT 'OUT', 'BANK_TRANSFER', 'WITHDRAWAL', w.`reference`, w.`reference`, w.`amount`, w.`status`, c.`bank`, c.`accountNumber`, c.`name`, w.`description`, w.`walletId`, w.`channelId`, w.`id`,
       w.`status` <> 'PENDING', w.`transaction_completed_at`, w.`createdAt`, w.`updatedAt`
FROM `WithdrawHistory` w
LEFT JOIN `WithdrawChannel` c ON c.`id` = w.`channelId`;

-- Amatugunda Monk Club fees and orders
INSERT IGNORE INTO `marz_transactions`
  (`direction`, `kind`, `purpose`, `reference`, `amount`, `charge`, `status`, `phone`, `description`, `counterparty`, `failureReason`, `clubPaymentId`, `settled`, `completedAt`, `createdAt`, `updatedAt`)
SELECT 'IN', 'COLLECTION', CONCAT('CLUB_', p.`purpose`), p.`reference`, p.`totalCharged`, p.`marzFee` + p.`serviceFee`,
       CASE p.`status` WHEN 'SUCCESSFUL' THEN 'COMPLETED' WHEN 'FAILED' THEN 'FAILED' ELSE 'PENDING' END,
       p.`phone`, CASE p.`purpose` WHEN 'ORDER' THEN 'Club order' ELSE 'Club registration fee' END, p.`memberName`, p.`failureNote`, p.`id`,
       p.`status` <> 'PENDING', p.`completedAt`, p.`createdAt`, p.`updatedAt`
FROM `club_payments` p;

-- Club wallet payouts
INSERT IGNORE INTO `marz_transactions`
  (`direction`, `kind`, `purpose`, `reference`, `marzId`, `amount`, `status`, `bankName`, `accountNumber`, `accountName`, `description`, `channelId`, `initiatedById`, `settled`, `completedAt`, `createdAt`, `updatedAt`)
SELECT 'OUT', 'BANK_TRANSFER', 'CLUB_PAYOUT', p.`reference`, p.`reference`, p.`amount`,
       CASE p.`status` WHEN 'SUCCESSFUL' THEN 'COMPLETED' WHEN 'FAILED' THEN 'FAILED' ELSE 'PROCESSING' END,
       c.`bank`, c.`accountNumber`, c.`name`, COALESCE(p.`description`, 'Club wallet payout'), p.`channelId`, p.`requestedBy`,
       p.`status` <> 'PENDING', p.`completedAt`, p.`createdAt`, p.`updatedAt`
FROM `club_payouts` p
LEFT JOIN `WithdrawChannel` c ON c.`id` = p.`channelId`;
