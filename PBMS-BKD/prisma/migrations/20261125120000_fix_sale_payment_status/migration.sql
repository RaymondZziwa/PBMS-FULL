-- Sales with nothing left to pay were saved as PARTIALLY_PAID when part of the
-- payment was cash or Prof MoMo. Set each status from its balance.
UPDATE `sales` SET `status` = 'FULLY_PAID' WHERE `balance` <= 0 AND `status` <> 'FULLY_PAID';
UPDATE `sales` SET `status` = 'UNPAID' WHERE `balance` > 0 AND `balance` >= `total` AND `status` <> 'UNPAID';
UPDATE `sales` SET `status` = 'PARTIALLY_PAID' WHERE `balance` > 0 AND `balance` < `total` AND `status` <> 'PARTIALLY_PAID';

UPDATE `massage_sales` SET `status` = 'FULLY_PAID' WHERE `balance` <= 0 AND `status` <> 'FULLY_PAID';
UPDATE `massage_sales` SET `status` = 'UNPAID' WHERE `balance` > 0 AND `balance` >= `total` AND `status` <> 'UNPAID';
UPDATE `massage_sales` SET `status` = 'PARTIALLY_PAID' WHERE `balance` > 0 AND `balance` < `total` AND `status` <> 'PARTIALLY_PAID';

UPDATE `exhibition_sales` SET `status` = 'FULLY_PAID' WHERE `balance` <= 0 AND `status` <> 'FULLY_PAID';
UPDATE `exhibition_sales` SET `status` = 'UNPAID' WHERE `balance` > 0 AND `balance` >= `total` AND `status` <> 'UNPAID';
UPDATE `exhibition_sales` SET `status` = 'PARTIALLY_PAID' WHERE `balance` > 0 AND `balance` < `total` AND `status` <> 'PARTIALLY_PAID';
