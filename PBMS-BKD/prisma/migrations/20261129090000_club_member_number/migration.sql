-- Club member numbers (111, 112, 113…) and "Any other ID" documents.
ALTER TABLE `club_members` ADD COLUMN `idTypeOther` VARCHAR(80) NULL,
    ADD COLUMN `memberNumber` INTEGER NULL;

CREATE UNIQUE INDEX `club_members_memberNumber_key` ON `club_members`(`memberNumber`);
