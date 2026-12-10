-- CreateTable
CREATE TABLE `SocialPublishJob` (
    `id` VARCHAR(191) NOT NULL,
    `publishRequestId` VARCHAR(128) NOT NULL,
    `activeLockKey` VARCHAR(128) NULL,
    `contentHash` VARCHAR(64) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `renderJobId` VARCHAR(191) NULL,
    `socialAccountId` VARCHAR(191) NULL,
    `initiatedByAdminId` INTEGER NULL,
    `historicalPlatform` ENUM('INSTAGRAM', 'FACEBOOK', 'YOUTUBE', 'X') NOT NULL,
    `historicalAccountName` VARCHAR(255) NOT NULL,
    `historicalAccountHandle` VARCHAR(255) NULL,
    `historicalAdminName` VARCHAR(255) NULL,
    `historicalAdminEmail` VARCHAR(255) NULL,
    `historicalProjectTitle` VARCHAR(255) NOT NULL,
    `historicalVideoDuration` INTEGER NULL,
    `historicalVideoAspectRatio` VARCHAR(32) NULL,
    `contentSnapshot` JSON NOT NULL,
    `status` ENUM('PENDING', 'CLAIMED', 'PROCESSING', 'PUBLISHED', 'FAILED', 'CANCELLED', 'UNKNOWN_OUTCOME') NOT NULL DEFAULT 'PENDING',
    `currentAttemptNumber` INTEGER NOT NULL DEFAULT 1,
    `progress` INTEGER NOT NULL DEFAULT 0,
    `stage` VARCHAR(120) NULL,
    `verificationType` ENUM('API_VERIFIED', 'ADMIN_ATTESTED') NULL,
    `platformPostId` VARCHAR(255) NULL,
    `publishedUrl` VARCHAR(1024) NULL,
    `workerId` VARCHAR(120) NULL,
    `leaseVersion` INTEGER NOT NULL DEFAULT 1,
    `leaseExpiresAt` DATETIME(3) NULL,
    `lastHeartbeatAt` DATETIME(3) NULL,
    `retryCount` INTEGER NOT NULL DEFAULT 0,
    `maxRetries` INTEGER NOT NULL DEFAULT 3,
    `isDeleted` BOOLEAN NOT NULL DEFAULT false,
    `deletedAt` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `SocialPublishJob_publishRequestId_key`(`publishRequestId`),
    UNIQUE INDEX `SocialPublishJob_activeLockKey_key`(`activeLockKey`),
    INDEX `SocialPublishJob_projectId_createdAt_idx`(`projectId`, `createdAt`),
    INDEX `SocialPublishJob_renderJobId_idx`(`renderJobId`),
    INDEX `SocialPublishJob_socialAccountId_status_idx`(`socialAccountId`, `status`),
    INDEX `SocialPublishJob_initiatedByAdminId_status_idx`(`initiatedByAdminId`, `status`),
    INDEX `SocialPublishJob_status_leaseExpiresAt_idx`(`status`, `leaseExpiresAt`),
    INDEX `SocialPublishJob_historicalPlatform_status_idx`(`historicalPlatform`, `status`),
    INDEX `SocialPublishJob_isDeleted_idx`(`isDeleted`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SocialPublishAttempt` (
    `id` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NOT NULL,
    `attemptNumber` INTEGER NOT NULL,
    `workerId` VARCHAR(120) NOT NULL,
    `status` ENUM('CLAIMED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'ABORTED_AMBIGUOUS') NOT NULL DEFAULT 'CLAIMED',
    `dispatchOperation` VARCHAR(64) NULL,
    `dispatchedAt` DATETIME(3) NULL,
    `platformExternalId` VARCHAR(255) NULL,
    `encryptedSessionData` TEXT NULL,
    `errorMessage` TEXT NULL,
    `errorDetails` JSON NULL,
    `platformPostId` VARCHAR(255) NULL,
    `publishedUrl` VARCHAR(1024) NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,

    INDEX `SocialPublishAttempt_jobId_status_idx`(`jobId`, `status`),
    INDEX `SocialPublishAttempt_workerId_startedAt_idx`(`workerId`, `startedAt`),
    UNIQUE INDEX `SocialPublishAttempt_jobId_attemptNumber_key`(`jobId`, `attemptNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SocialPublishResolution` (
    `id` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NOT NULL,
    `resolvedByAdminId` INTEGER NULL,
    `historicalResolvedByAdminName` VARCHAR(255) NULL,
    `resolutionType` ENUM('CONFIRMED_NOT_PUBLISHED_RETRY', 'RESOLVE_AS_PUBLISHED') NOT NULL,
    `verificationType` ENUM('API_VERIFIED', 'ADMIN_ATTESTED') NULL,
    `suppliedPostUrlOrId` VARCHAR(1024) NULL,
    `resolutionNotes` TEXT NOT NULL,
    `attemptNumberAtResolution` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SocialPublishResolution_jobId_createdAt_idx`(`jobId`, `createdAt`),
    INDEX `SocialPublishResolution_resolvedByAdminId_idx`(`resolvedByAdminId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `SocialPublishJob` ADD CONSTRAINT `SocialPublishJob_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `VideoProject`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SocialPublishJob` ADD CONSTRAINT `SocialPublishJob_renderJobId_fkey` FOREIGN KEY (`renderJobId`) REFERENCES `VideoRenderJob`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SocialPublishJob` ADD CONSTRAINT `SocialPublishJob_socialAccountId_fkey` FOREIGN KEY (`socialAccountId`) REFERENCES `SocialMediaAccount`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SocialPublishJob` ADD CONSTRAINT `SocialPublishJob_initiatedByAdminId_fkey` FOREIGN KEY (`initiatedByAdminId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SocialPublishAttempt` ADD CONSTRAINT `SocialPublishAttempt_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `SocialPublishJob`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SocialPublishResolution` ADD CONSTRAINT `SocialPublishResolution_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `SocialPublishJob`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SocialPublishResolution` ADD CONSTRAINT `SocialPublishResolution_resolvedByAdminId_fkey` FOREIGN KEY (`resolvedByAdminId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
