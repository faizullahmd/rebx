-- CreateTable
CREATE TABLE `SocialMediaAccount` (
    `id` VARCHAR(191) NOT NULL,
    `platform` ENUM('INSTAGRAM', 'FACEBOOK', 'YOUTUBE', 'X') NOT NULL,
    `status` ENUM('CONNECTED', 'DISCONNECTED', 'EXPIRED', 'REVOKED') NOT NULL DEFAULT 'DISCONNECTED',
    `connectedByAdminId` INTEGER NOT NULL,
    `platformAccountId` VARCHAR(255) NULL,
    `platformAccountName` VARCHAR(255) NULL,
    `platformAccountHandle` VARCHAR(255) NULL,
    `encryptedAccessToken` TEXT NULL,
    `encryptedRefreshToken` TEXT NULL,
    `tokenExpiresAt` DATETIME(3) NULL,
    `scopes` TEXT NULL,
    `metadata` JSON NULL,
    `connectedAt` DATETIME(3) NULL,
    `disconnectedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SocialMediaAccount_platform_status_idx`(`platform`, `status`),
    INDEX `SocialMediaAccount_connectedByAdminId_status_idx`(`connectedByAdminId`, `status`),
    UNIQUE INDEX `SocialMediaAccount_connectedByAdminId_platform_key`(`connectedByAdminId`, `platform`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OAuthState` (
    `id` VARCHAR(191) NOT NULL,
    `state` VARCHAR(128) NOT NULL,
    `platform` ENUM('INSTAGRAM', 'FACEBOOK', 'YOUTUBE', 'X') NOT NULL,
    `adminId` INTEGER NOT NULL,
    `redirectUri` VARCHAR(512) NOT NULL,
    `metadata` JSON NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `consumedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `OAuthState_state_key`(`state`),
    INDEX `OAuthState_state_idx`(`state`),
    INDEX `OAuthState_adminId_platform_idx`(`adminId`, `platform`),
    INDEX `OAuthState_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `SocialMediaAccount` ADD CONSTRAINT `SocialMediaAccount_connectedByAdminId_fkey` FOREIGN KEY (`connectedByAdminId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OAuthState` ADD CONSTRAINT `OAuthState_adminId_fkey` FOREIGN KEY (`adminId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
