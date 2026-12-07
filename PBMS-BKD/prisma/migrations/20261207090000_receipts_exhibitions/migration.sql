-- Receipt numbers for every sale (POS, massage, exhibitions, Monk Shop),
-- and the rebuilt exhibitions module (status, own store, payments, voids).

-- ---------------------------------------------------------------- receipt numbers
CREATE TABLE `receipt_sequences` (
    `series` VARCHAR(10) NOT NULL,
    `year` INTEGER NOT NULL,
    `last` INTEGER NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`series`, `year`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sales` ADD COLUMN `receiptNumber` VARCHAR(24) NULL;
ALTER TABLE `massage_sales` ADD COLUMN `receiptNumber` VARCHAR(24) NULL;
ALTER TABLE `exhibition_sales` ADD COLUMN `receiptNumber` VARCHAR(24) NULL;
ALTER TABLE `club_orders` ADD COLUMN `receiptNumber` VARCHAR(24) NULL;

-- Number the sales already made, per year in the order they were made,
-- then continue the sequences from there.
UPDATE `sales` s
JOIN (SELECT `id`, YEAR(`createdAt`) AS y, ROW_NUMBER() OVER (PARTITION BY YEAR(`createdAt`) ORDER BY `id`) AS n FROM `sales`) r ON r.`id` = s.`id`
SET s.`receiptNumber` = CONCAT('RCP-', r.y, '-', LPAD(r.n, 6, '0'));
INSERT INTO `receipt_sequences` (`series`, `year`, `last`, `updatedAt`)
SELECT 'RCP', YEAR(`createdAt`), COUNT(*), CURRENT_TIMESTAMP(3) FROM `sales` GROUP BY YEAR(`createdAt`);

UPDATE `massage_sales` s
JOIN (SELECT `id`, YEAR(`createdAt`) AS y, ROW_NUMBER() OVER (PARTITION BY YEAR(`createdAt`) ORDER BY `id`) AS n FROM `massage_sales`) r ON r.`id` = s.`id`
SET s.`receiptNumber` = CONCAT('MSG-', r.y, '-', LPAD(r.n, 6, '0'));
INSERT INTO `receipt_sequences` (`series`, `year`, `last`, `updatedAt`)
SELECT 'MSG', YEAR(`createdAt`), COUNT(*), CURRENT_TIMESTAMP(3) FROM `massage_sales` GROUP BY YEAR(`createdAt`);

UPDATE `exhibition_sales` s
JOIN (SELECT `id`, YEAR(`createdAt`) AS y, ROW_NUMBER() OVER (PARTITION BY YEAR(`createdAt`) ORDER BY `id`) AS n FROM `exhibition_sales`) r ON r.`id` = s.`id`
SET s.`receiptNumber` = CONCAT('EXR-', r.y, '-', LPAD(r.n, 6, '0'));
INSERT INTO `receipt_sequences` (`series`, `year`, `last`, `updatedAt`)
SELECT 'EXR', YEAR(`createdAt`), COUNT(*), CURRENT_TIMESTAMP(3) FROM `exhibition_sales` GROUP BY YEAR(`createdAt`);

UPDATE `club_orders` s
JOIN (SELECT `id`, YEAR(`createdAt`) AS y, ROW_NUMBER() OVER (PARTITION BY YEAR(`createdAt`) ORDER BY `id`) AS n FROM `club_orders`) r ON r.`id` = s.`id`
SET s.`receiptNumber` = CONCAT('MCR-', r.y, '-', LPAD(r.n, 6, '0'));
INSERT INTO `receipt_sequences` (`series`, `year`, `last`, `updatedAt`)
SELECT 'MCR', YEAR(`createdAt`), COUNT(*), CURRENT_TIMESTAMP(3) FROM `club_orders` GROUP BY YEAR(`createdAt`);

CREATE UNIQUE INDEX `sales_receiptNumber_key` ON `sales`(`receiptNumber`);
CREATE UNIQUE INDEX `massage_sales_receiptNumber_key` ON `massage_sales`(`receiptNumber`);
CREATE UNIQUE INDEX `exhibition_sales_receiptNumber_key` ON `exhibition_sales`(`receiptNumber`);
CREATE UNIQUE INDEX `club_orders_receiptNumber_key` ON `club_orders`(`receiptNumber`);

-- ---------------------------------------------------------------- exhibitions
ALTER TABLE `exhibitions`
    ADD COLUMN `status` ENUM('PLANNED', 'ACTIVE', 'CLOSED') NOT NULL DEFAULT 'PLANNED',
    ADD COLUMN `organizer` VARCHAR(160) NULL,
    ADD COLUMN `boothNumber` VARCHAR(60) NULL,
    ADD COLUMN `budget` DECIMAL(14, 2) NULL,
    ADD COLUMN `salesTarget` DECIMAL(14, 2) NULL,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `openedAt` DATETIME(3) NULL,
    ADD COLUMN `closedAt` DATETIME(3) NULL,
    ADD COLUMN `closedById` INTEGER NULL,
    ADD COLUMN `closingNote` VARCHAR(500) NULL;
CREATE INDEX `exhibitions_status_idx` ON `exhibitions`(`status`);

-- Existing exhibitions: finished ones are closed, running ones are open.
UPDATE `exhibitions` SET `status` = 'CLOSED', `closedAt` = `endDate` WHERE `endDate` < CURRENT_TIMESTAMP(3);
UPDATE `exhibitions` SET `status` = 'ACTIVE', `openedAt` = `startDate` WHERE `status` = 'PLANNED' AND `startDate` <= CURRENT_TIMESTAMP(3);

ALTER TABLE `exhibition_stores`
    ADD COLUMN `authorizedPersonnel` JSON NULL,
    ADD COLUMN `sourceStoreId` INTEGER NULL;

ALTER TABLE `exhibition_inventory` ADD COLUMN `sellingPrice` DECIMAL(10, 2) NULL;

ALTER TABLE `exhibition_inventory_records`
    ADD COLUMN `movement` VARCHAR(20) NULL,
    ADD COLUMN `balanceAfter` DOUBLE NULL,
    ADD COLUMN `mainStoreId` INTEGER NULL,
    ADD COLUMN `reference` VARCHAR(40) NULL;

ALTER TABLE `exhibition_sales`
    ADD COLUMN `exhibitionId` INTEGER NULL,
    ADD COLUMN `discount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `voided` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `voidReason` VARCHAR(300) NULL,
    ADD COLUMN `voidedAt` DATETIME(3) NULL,
    ADD COLUMN `voidedById` INTEGER NULL;
-- Every sale belongs to its exhibition directly (it was only through the store).
UPDATE `exhibition_sales` s JOIN `exhibition_stores` st ON st.`id` = s.`exhibitionStoreId` SET s.`exhibitionId` = st.`exhibitionId`;
CREATE INDEX `exhibition_sales_exhibitionId_createdAt_idx` ON `exhibition_sales`(`exhibitionId`, `createdAt`);
ALTER TABLE `exhibition_sales` ADD CONSTRAINT `exhibition_sales_exhibitionId_fkey` FOREIGN KEY (`exhibitionId`) REFERENCES `exhibitions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `exhibition_sale_payments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `saleId` INTEGER NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `method` ENUM('CASH', 'MTN_MOMO', 'AIRTEL_MOMO', 'CARD', 'PROF_MOMO', 'PATIENT_ACCOUNT') NOT NULL,
    `reference` VARCHAR(80) NULL,
    `receivedById` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `exhibition_sale_payments_saleId_idx`(`saleId`),
    INDEX `exhibition_sale_payments_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `exhibition_sale_payments` ADD CONSTRAINT `exhibition_sale_payments_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `exhibition_sales`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `ExhibitionExpenses`
    ADD COLUMN `paidTo` VARCHAR(160) NULL,
    ADD COLUMN `paymentMethod` VARCHAR(20) NULL,
    ADD COLUMN `reference` VARCHAR(80) NULL,
    ADD COLUMN `recordedBy` INTEGER NULL;
CREATE INDEX `ExhibitionExpenses_exhibitionId_dateIncurred_idx` ON `ExhibitionExpenses`(`exhibitionId`, `dateIncurred`);
