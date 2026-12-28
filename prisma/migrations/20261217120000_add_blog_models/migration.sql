-- CreateTable
CREATE TABLE `BlogPost` (
    `id` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(255) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `seoTitle` VARCHAR(255) NOT NULL,
    `metaDescription` VARCHAR(320) NOT NULL,
    `excerpt` TEXT NULL,
    `content` LONGTEXT NOT NULL,
    `coverImageUrl` TEXT NULL,
    `images` JSON NULL,
    `tags` JSON NULL,
    `readingTimeMinutes` INTEGER NOT NULL DEFAULT 5,
    `wordCount` INTEGER NOT NULL DEFAULT 0,
    `status` ENUM('PENDING_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'REJECTED') NOT NULL DEFAULT 'PENDING_REVIEW',
    `sourceProjectId` VARCHAR(191) NULL,
    `sourceSocialJobId` VARCHAR(128) NULL,
    `sourceSnapshot` JSON NULL,
    `approvedById` INTEGER NULL,
    `approvedAt` DATETIME(3) NULL,
    `rejectedAt` DATETIME(3) NULL,
    `rejectionReason` TEXT NULL,
    `scheduledFor` DATETIME(3) NULL,
    `publishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `BlogPost_slug_key`(`slug`),
    UNIQUE INDEX `BlogPost_sourceProjectId_key`(`sourceProjectId`),
    INDEX `BlogPost_status_publishedAt_idx`(`status`, `publishedAt`),
    INDEX `BlogPost_status_scheduledFor_idx`(`status`, `scheduledFor`),
    INDEX `BlogPost_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BlogGenerationLog` (
    `id` VARCHAR(191) NOT NULL,
    `blogPostId` VARCHAR(191) NULL,
    `sourceProjectId` VARCHAR(128) NULL,
    `triggerType` VARCHAR(64) NOT NULL,
    `status` ENUM('STARTED', 'SUCCESS', 'SKIPPED', 'FAILED') NOT NULL DEFAULT 'STARTED',
    `attemptNumber` INTEGER NOT NULL DEFAULT 1,
    `modelName` VARCHAR(128) NULL,
    `message` TEXT NULL,
    `errorDetails` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,

    INDEX `BlogGenerationLog_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `BlogGenerationLog_sourceProjectId_idx`(`sourceProjectId`),
    INDEX `BlogGenerationLog_blogPostId_idx`(`blogPostId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `BlogPost` ADD CONSTRAINT `BlogPost_sourceProjectId_fkey` FOREIGN KEY (`sourceProjectId`) REFERENCES `VideoProject`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BlogPost` ADD CONSTRAINT `BlogPost_approvedById_fkey` FOREIGN KEY (`approvedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BlogGenerationLog` ADD CONSTRAINT `BlogGenerationLog_blogPostId_fkey` FOREIGN KEY (`blogPostId`) REFERENCES `BlogPost`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
