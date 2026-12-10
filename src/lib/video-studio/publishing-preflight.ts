import "server-only";

import path from "path";
import fs from "fs/promises";
import { prisma } from "@/lib/prisma";
import { getActivePublishJobForTarget, type SocialPlatform } from "@/lib/data/social-publishing";
import {
  getPrivateVideoStudioDir,
  getPublishingStorageProvider,
} from "@/lib/publishing-worker/asset-service";
import { parseScopeTokens } from "@/lib/publishing-worker/adapters/instagram";
import { sanitizeSocialText } from "@/lib/video-studio/schemas";

/* =====================================================================
 * Types and Interfaces
 * ===================================================================== */

export interface VideoAssetPreflightResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  metadata?: {
    projectId: string;
    renderJobId: string;
    projectTitle: string;
    format: string;
    durationSec: number | null;
    aspectRatio: string | null;
    dimensions: string | null;
    outputStorageKey: string;
    storageProvider: "spaces" | "local";
  };
}

export interface PlatformPreflightResult {
  platform: SocialPlatform;
  socialAccountId: string;
  accountName?: string;
  accountHandle?: string | null;
  valid: boolean;
  errors: string[];
  warnings: string[];
  tokenStatus: {
    storedTokenPresent: boolean;
    tokenExpiresAt: string | null;
    isExpired: boolean;
    hasRefreshToken: boolean;
    statusNote: string;
  };
  contentStatus: {
    valid: boolean;
    characterCount: number;
    tagCount: number;
    limits: {
      maxCharacters: number;
      maxTags?: number;
    };
  };
}

export interface TargetPublishContentInput {
  title?: string;
  caption?: string;
  description?: string;
  tags?: string[];
  categoryId?: string;
  privacyStatus?: "public" | "unlisted" | "private";
  selfDeclaredMadeForKids?: boolean;
}

export interface PublishingTargetInput {
  platform: SocialPlatform;
  socialAccountId: string;
  publishRequestId?: string;
  content: TargetPublishContentInput;
}

export interface PublishingPreflightReport {
  overallValid: boolean;
  video: VideoAssetPreflightResult;
  targets: Record<string, PlatformPreflightResult>;
}

/* =====================================================================
 * 1. Video Asset Preflight Validation
 * ===================================================================== */

export async function validateVideoAssetForPublishing(
  projectId: string,
  renderJobId: string
): Promise<VideoAssetPreflightResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Fetch Project
  const project = await prisma.videoProject.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      aspectRatio: true,
      status: true,
    },
  });

  if (!project) {
    return {
      valid: false,
      errors: [`Video project with ID "${projectId}" was not found.`],
      warnings: [],
    };
  }

  // 2. Fetch Render Job
  const renderJob = await prisma.videoRenderJob.findUnique({
    where: { id: renderJobId },
    select: {
      id: true,
      projectId: true,
      status: true,
      outputStorageKey: true,
      outputMetadata: true,
      snapshot: true,
    },
  });

  if (!renderJob) {
    return {
      valid: false,
      errors: [`Video render job with ID "${renderJobId}" was not found.`],
      warnings: [],
    };
  }

  // 3. Verify Project/Render Relationship
  if (renderJob.projectId !== projectId) {
    errors.push(
      `Render job "${renderJobId}" belongs to project "${renderJob.projectId}", not "${projectId}".`
    );
  }

  // 4. Verify Completed Status
  if (renderJob.status !== "COMPLETED") {
    errors.push(
      `Video render is not completed (current status: "${renderJob.status}"). Only COMPLETED renders can be published.`
    );
  }

  // 5. Verify Output Storage Key
  const rawKey = renderJob.outputStorageKey?.trim() || "";
  if (!rawKey) {
    errors.push("Render job does not have an output storage key.");
  } else if (rawKey.includes("..") || /[\0\r\n]/.test(rawKey)) {
    errors.push(`Render job output storage key contains illegal path traversal characters: "${rawKey}".`);
  }

  // Extract metadata
  const outputMeta = (renderJob.outputMetadata && typeof renderJob.outputMetadata === "object"
    ? renderJob.outputMetadata
    : {}) as Record<string, unknown>;
  const snapshot = (renderJob.snapshot && typeof renderJob.snapshot === "object"
    ? renderJob.snapshot
    : {}) as Record<string, unknown>;
  const videoSettings = (snapshot.videoSettings && typeof snapshot.videoSettings === "object"
    ? snapshot.videoSettings
    : {}) as Record<string, unknown>;

  // Format
  const format =
    typeof outputMeta.format === "string"
      ? outputMeta.format.toLowerCase()
      : rawKey.toLowerCase().endsWith(".mp4")
      ? "mp4"
      : "unknown";

  if (format !== "mp4") {
    errors.push(`Unsupported video format: "${format}". Social platforms require MP4 video.`);
  }

  // Duration
  const durationSec: number | null =
    typeof outputMeta.totalDurationSec === "number"
      ? (outputMeta.totalDurationSec as number)
      : typeof outputMeta.duration === "number"
      ? (outputMeta.duration as number)
      : typeof videoSettings.totalCalculatedDuration === "number"
      ? (videoSettings.totalCalculatedDuration as number)
      : null;

  if (durationSec === null || durationSec <= 0) {
    warnings.push("Video duration could not be extracted from render metadata.");
  }

  // Aspect Ratio
  const aspectRatio: string | null =
    typeof outputMeta.aspectRatio === "string"
      ? (outputMeta.aspectRatio as string)
      : typeof videoSettings.aspectRatio === "string"
      ? (videoSettings.aspectRatio as string)
      : project.aspectRatio || null;

  // Dimensions
  const dimensions: string | null =
    typeof outputMeta.width === "number" && typeof outputMeta.height === "number"
      ? `${outputMeta.width}x${outputMeta.height}`
      : aspectRatio === "9:16"
      ? "1080x1920"
      : "1920x1080";

  // 6. Check Local Storage Accessibility if local provider
  let storageProvider: "spaces" | "local" = "spaces";
  try {
    storageProvider = getPublishingStorageProvider();
  } catch {
    storageProvider = "local";
  }

  if (storageProvider === "local" || rawKey.startsWith("local-private:")) {
    try {
      const privateStudioRoot = getPrivateVideoStudioDir();
      let targetPath: string;
      if (rawKey.startsWith("local-private:")) {
        const filename = rawKey.slice("local-private:".length);
        targetPath = path.join(privateStudioRoot, filename);
      } else {
        const filename = path.posix.basename(rawKey);
        targetPath = path.join(privateStudioRoot, projectId, "renders", filename);
      }

      await fs.stat(targetPath);
    } catch {
      errors.push(`Local render output file is not accessible on the server filesystem: "${rawKey}".`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    metadata: {
      projectId: project.id,
      renderJobId: renderJob.id,
      projectTitle: project.title,
      format,
      durationSec,
      aspectRatio,
      dimensions,
      outputStorageKey: rawKey,
      storageProvider,
    },
  };
}

/* =====================================================================
 * 2. Instagram Reels Preflight Validation
 * ===================================================================== */

export async function validateInstagramPublishTarget(
  adminId: number,
  renderJobId: string,
  socialAccountId: string,
  content: TargetPublishContentInput,
  videoInfo: VideoAssetPreflightResult,
  publishRequestId?: string
): Promise<PlatformPreflightResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Fetch Account
  const account = await prisma.socialMediaAccount.findUnique({
    where: { id: socialAccountId },
  });

  if (!account) {
    return {
      platform: "INSTAGRAM",
      socialAccountId,
      valid: false,
      errors: [`Instagram account "${socialAccountId}" not found.`],
      warnings: [],
      tokenStatus: {
        storedTokenPresent: false,
        tokenExpiresAt: null,
        isExpired: true,
        hasRefreshToken: false,
        statusNote: "Account record missing in database.",
      },
      contentStatus: { valid: false, characterCount: 0, tagCount: 0, limits: { maxCharacters: 2200, maxTags: 15 } },
    };
  }

  // 2. Platform match
  if (account.platform !== "INSTAGRAM") {
    errors.push(`Expected Instagram account, but account platform is "${account.platform}".`);
  }

  // 3. Admin Ownership
  if (account.connectedByAdminId !== adminId) {
    errors.push("Unauthorized: This Instagram account was connected by another administrator.");
  }

  // 4. Status
  if (account.status !== "CONNECTED") {
    errors.push(`Instagram account is not connected (status: "${account.status}").`);
  }

  // 5. Platform Account ID
  if (!account.platformAccountId || !account.platformAccountId.trim()) {
    errors.push("Instagram account is missing a valid platform account ID.");
  }

  // 6. OAuth Scopes (Exact scope token matching)
  const scopeTokens = parseScopeTokens(account.scopes);
  const hasPublishScope =
    scopeTokens.includes("instagram_business_content_publish") ||
    scopeTokens.includes("instagram_business_content_publishing");
  if (!hasPublishScope) {
    errors.push(
      "Instagram account is missing required OAuth scope: instagram_business_content_publish. Reauthorization is required."
    );
  }

  // 7. Token Expiry Check (Stored info only; zero live API calls)
  const isExpired = account.tokenExpiresAt ? new Date(account.tokenExpiresAt).getTime() <= Date.now() : false;
  const isExpiringSoon = account.tokenExpiresAt
    ? new Date(account.tokenExpiresAt).getTime() - Date.now() < 300000
    : false;

  let tokenNote = "Stored access token present.";
  if (isExpired) {
    warnings.push("Stored Instagram token is expired. The background worker will attempt token refresh at publish time.");
    tokenNote = "Token is expired. Worker will attempt refresh during dispatch.";
  } else if (isExpiringSoon) {
    warnings.push("Instagram token expires within 5 minutes. The worker will refresh it automatically.");
    tokenNote = "Token expiring soon; worker will refresh automatically.";
  }

  // 8. Video Constraints for Instagram Reels
  if (videoInfo.metadata) {
    const ratio = videoInfo.metadata.aspectRatio;
    if (ratio && ratio !== "9:16" && ratio !== "1:1") {
      errors.push(`Instagram Reels requires 9:16 vertical or 1:1 square video. Found aspect ratio: "${ratio}".`);
    }

    const dur = videoInfo.metadata.durationSec;
    if (dur !== null && dur !== undefined) {
      if (dur < 3) {
        errors.push(`Video duration (${dur}s) is too short for Instagram Reels (minimum 3 seconds).`);
      } else if (dur > 900) {
        errors.push(`Video duration (${dur}s) exceeds Instagram Reels maximum limit of 15 minutes (900 seconds).`);
      }
    }
  }

  // 9. Content Limits
  const rawCaption = content.caption || content.title || "";
  const cleanCaption = sanitizeSocialText(rawCaption);
  const tags = Array.isArray(content.tags) ? content.tags.filter(Boolean) : [];

  if (cleanCaption.length > 2200) {
    errors.push(`Instagram caption exceeds maximum limit of 2,200 characters (found ${cleanCaption.length}).`);
  }
  if (tags.length > 15) {
    errors.push(`Instagram allows a maximum of 15 hashtags (found ${tags.length}).`);
  }

  // 10. Active Lock Detection
  const activeJob = await getActivePublishJobForTarget(renderJobId, socialAccountId);
  if (activeJob && (!publishRequestId || activeJob.publishRequestId !== publishRequestId)) {
    errors.push(
      `An active publish job (${activeJob.id}) is already in progress for this video on Instagram (status: ${activeJob.status}).`
    );
  }

  return {
    platform: "INSTAGRAM",
    socialAccountId,
    accountName: (account.platformAccountName || account.platformAccountId) ?? undefined,
    accountHandle: account.platformAccountHandle,
    valid: errors.length === 0,
    errors,
    warnings,
    tokenStatus: {
      storedTokenPresent: Boolean(account.encryptedAccessToken),
      tokenExpiresAt: account.tokenExpiresAt ? account.tokenExpiresAt.toISOString() : null,
      isExpired,
      hasRefreshToken: false, // Instagram uses long-lived user token exchange, not refresh token
      statusNote: tokenNote,
    },
    contentStatus: {
      valid: cleanCaption.length <= 2200 && tags.length <= 15,
      characterCount: cleanCaption.length,
      tagCount: tags.length,
      limits: { maxCharacters: 2200, maxTags: 15 },
    },
  };
}

/* =====================================================================
 * 3. Facebook Page Video Preflight Validation
 * ===================================================================== */

export async function validateFacebookPublishTarget(
  adminId: number,
  renderJobId: string,
  socialAccountId: string,
  content: TargetPublishContentInput,
  videoInfo: VideoAssetPreflightResult,
  publishRequestId?: string
): Promise<PlatformPreflightResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Fetch Account
  const account = await prisma.socialMediaAccount.findUnique({
    where: { id: socialAccountId },
  });

  if (!account) {
    return {
      platform: "FACEBOOK",
      socialAccountId,
      valid: false,
      errors: [`Facebook account "${socialAccountId}" not found.`],
      warnings: [],
      tokenStatus: {
        storedTokenPresent: false,
        tokenExpiresAt: null,
        isExpired: true,
        hasRefreshToken: false,
        statusNote: "Account record missing in database.",
      },
      contentStatus: { valid: false, characterCount: 0, tagCount: 0, limits: { maxCharacters: 5000 } },
    };
  }

  // 2. Platform match
  if (account.platform !== "FACEBOOK") {
    errors.push(`Expected Facebook account, but account platform is "${account.platform}".`);
  }

  // 3. Admin Ownership
  if (account.connectedByAdminId !== adminId) {
    errors.push("Unauthorized: This Facebook account was connected by another administrator.");
  }

  // 4. Status
  if (account.status !== "CONNECTED") {
    errors.push(`Facebook account is not connected (status: "${account.status}").`);
  }

  // 5. Platform Account ID (Facebook Page ID)
  if (!account.platformAccountId || !account.platformAccountId.trim()) {
    errors.push("Facebook account is missing a valid platformAccountId (Facebook Page ID).");
  }

  // 6. OAuth Scope Verification (pages_manage_posts required)
  const scopeStr = typeof account.scopes === "string" ? account.scopes : JSON.stringify(account.scopes || "");
  if (!scopeStr.includes("pages_manage_posts")) {
    errors.push("Facebook account is missing required OAuth scope: pages_manage_posts. Reconnection is required.");
  }

  // 7. Page Task Verification (CREATE_CONTENT required; MANAGE alone rejected)
  const meta = (account.metadata && typeof account.metadata === "object"
    ? account.metadata
    : {}) as Record<string, unknown>;
  const tasks = Array.isArray(meta.tasks) ? (meta.tasks as string[]) : [];

  if (tasks.length === 0) {
    errors.push(
      "Facebook account is missing verified Page tasks. Please reconnect the Facebook Page to verify the CREATE_CONTENT task."
    );
  } else if (!tasks.includes("CREATE_CONTENT")) {
    errors.push(
      "Account lacks required Facebook Page task: CREATE_CONTENT. MANAGE alone or moderation tasks do not satisfy video publishing requirements."
    );
  }

  // 8. Video Duration Limits for Facebook
  if (videoInfo.metadata) {
    const dur = videoInfo.metadata.durationSec;
    if (dur !== null && dur !== undefined) {
      if (dur < 1) {
        errors.push("Video duration is too short for Facebook video upload.");
      } else if (dur > 7200) {
        errors.push(`Video duration (${dur}s) exceeds Facebook maximum duration limit of 2 hours (7,200 seconds).`);
      }
    }
  }

  // 9. Content Limits
  const rawTitle = content.title || "";
  const rawDesc = content.description || content.caption || "";
  const cleanTitle = sanitizeSocialText(rawTitle);
  const cleanDesc = sanitizeSocialText(rawDesc);

  if (cleanTitle.length > 255) {
    errors.push(`Facebook video title cannot exceed 255 characters (found ${cleanTitle.length}).`);
  }
  if (cleanDesc.length > 5000) {
    errors.push(`Facebook video description cannot exceed 5,000 characters (found ${cleanDesc.length}).`);
  }

  // 10. Active Lock Detection
  const activeJob = await getActivePublishJobForTarget(renderJobId, socialAccountId);
  if (activeJob && (!publishRequestId || activeJob.publishRequestId !== publishRequestId)) {
    errors.push(
      `An active publish job (${activeJob.id}) is already in progress for this video on Facebook (status: ${activeJob.status}).`
    );
  }

  return {
    platform: "FACEBOOK",
    socialAccountId,
    accountName: (account.platformAccountName || account.platformAccountId) ?? undefined,
    accountHandle: account.platformAccountHandle,
    valid: errors.length === 0,
    errors,
    warnings,
    tokenStatus: {
      storedTokenPresent: Boolean(account.encryptedAccessToken),
      tokenExpiresAt: account.tokenExpiresAt ? account.tokenExpiresAt.toISOString() : null,
      isExpired: false, // Facebook Page access tokens are indefinite until revoked
      hasRefreshToken: false,
      statusNote: "Page access token stored (indefinite validity until revoked or Page password change).",
    },
    contentStatus: {
      valid: cleanTitle.length <= 255 && cleanDesc.length <= 5000,
      characterCount: cleanDesc.length,
      tagCount: 0,
      limits: { maxCharacters: 5000 },
    },
  };
}

/* =====================================================================
 * 4. YouTube Video Preflight Validation
 * ===================================================================== */

export async function validateYouTubePublishTarget(
  adminId: number,
  renderJobId: string,
  socialAccountId: string,
  content: TargetPublishContentInput,
  videoInfo: VideoAssetPreflightResult,
  publishRequestId?: string
): Promise<PlatformPreflightResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Fetch Account
  const account = await prisma.socialMediaAccount.findUnique({
    where: { id: socialAccountId },
  });

  if (!account) {
    return {
      platform: "YOUTUBE",
      socialAccountId,
      valid: false,
      errors: [`YouTube account "${socialAccountId}" not found.`],
      warnings: [],
      tokenStatus: {
        storedTokenPresent: false,
        tokenExpiresAt: null,
        isExpired: true,
        hasRefreshToken: false,
        statusNote: "Account record missing in database.",
      },
      contentStatus: { valid: false, characterCount: 0, tagCount: 0, limits: { maxCharacters: 5000, maxTags: 15 } },
    };
  }

  // 2. Platform match
  if (account.platform !== "YOUTUBE") {
    errors.push(`Expected YouTube account, but account platform is "${account.platform}".`);
  }

  // 3. Admin Ownership
  if (account.connectedByAdminId !== adminId) {
    errors.push("Unauthorized: This YouTube account was connected by another administrator.");
  }

  // 4. Status
  if (account.status !== "CONNECTED") {
    errors.push(`YouTube account is not connected (status: "${account.status}").`);
  }

  // 5. Channel ID
  if (!account.platformAccountId || !account.platformAccountId.trim()) {
    errors.push("YouTube account is missing a valid platformAccountId (channel ID).");
  }

  // 6. OAuth Scope Verification
  const scopeStr = typeof account.scopes === "string" ? account.scopes : JSON.stringify(account.scopes || "");
  const hasUploadScope =
    scopeStr.includes("youtube.upload") || scopeStr.includes("https://www.googleapis.com/auth/youtube.upload");
  if (!hasUploadScope) {
    errors.push(
      "YouTube account missing required permission: https://www.googleapis.com/auth/youtube.upload. Reconnection is required."
    );
  }

  // 7. Token Expiry & Refresh Token Availability
  const isExpired = account.tokenExpiresAt ? new Date(account.tokenExpiresAt).getTime() <= Date.now() : false;
  const isExpiringSoon = account.tokenExpiresAt
    ? new Date(account.tokenExpiresAt).getTime() - Date.now() < 300000
    : false;
  const hasRefreshToken = Boolean(account.encryptedRefreshToken);

  let tokenNote = "Stored Google OAuth access token present.";
  if (isExpired) {
    if (!hasRefreshToken) {
      errors.push("YouTube access token is expired and no refresh token is stored. Reconnection is required.");
      tokenNote = "Token is expired with no refresh token.";
    } else {
      warnings.push("YouTube access token is expired. Background worker will proactively refresh it at publish time.");
      tokenNote = "Token is expired; stored refresh token will be used by worker.";
    }
  } else if (isExpiringSoon && hasRefreshToken) {
    warnings.push("YouTube access token expires within 5 minutes. Background worker will refresh it automatically.");
    tokenNote = "Token expiring soon; stored refresh token available.";
  }

  // 8. Video Duration Limits for YouTube
  if (videoInfo.metadata) {
    const dur = videoInfo.metadata.durationSec;
    if (dur !== null && dur !== undefined) {
      if (dur < 1) {
        errors.push("Video duration is too short for YouTube video upload.");
      } else if (dur > 43200) {
        errors.push(`Video duration (${dur}s) exceeds YouTube maximum duration limit of 12 hours (43,200 seconds).`);
      }
    }
    // Shorts notice if 9:16
    if (videoInfo.metadata.aspectRatio === "9:16") {
      warnings.push("This 9:16 vertical video will be published to YouTube as a YouTube Short.");
    }
  }

  // 9. Content Limits & Mandatory Fields
  const rawTitle = content.title || "";
  const cleanTitle = sanitizeSocialText(rawTitle);
  if (!cleanTitle.trim()) {
    errors.push("YouTube video title is required.");
  } else if (cleanTitle.length > 100) {
    errors.push(`YouTube video title cannot exceed 100 characters (found ${cleanTitle.length}).`);
  }

  const rawDesc = content.description || content.caption || "";
  const cleanDesc = sanitizeSocialText(rawDesc);
  if (cleanDesc.length > 5000) {
    errors.push(`YouTube video description cannot exceed 5,000 characters (found ${cleanDesc.length}).`);
  }

  const tags = Array.isArray(content.tags) ? content.tags.filter(Boolean) : [];
  const combinedTagsLength = tags.join(",").length;
  if (combinedTagsLength > 500) {
    errors.push(`Combined YouTube video tags cannot exceed 500 characters (found ${combinedTagsLength}).`);
  }
  if (tags.length > 15) {
    errors.push(`YouTube allows a maximum of 15 tags (found ${tags.length}).`);
  }

  // Privacy Status Check
  if (content.privacyStatus) {
    if (!["public", "unlisted", "private"].includes(content.privacyStatus)) {
      errors.push(`Invalid privacy status: "${content.privacyStatus}". Expected "public", "unlisted", or "private".`);
    }
  }

  // 10. Active Lock Detection
  const activeJob = await getActivePublishJobForTarget(renderJobId, socialAccountId);
  if (activeJob && (!publishRequestId || activeJob.publishRequestId !== publishRequestId)) {
    errors.push(
      `An active publish job (${activeJob.id}) is already in progress for this video on YouTube (status: ${activeJob.status}).`
    );
  }

  return {
    platform: "YOUTUBE",
    socialAccountId,
    accountName: (account.platformAccountName || account.platformAccountId) ?? undefined,
    accountHandle: account.platformAccountHandle,
    valid: errors.length === 0,
    errors,
    warnings,
    tokenStatus: {
      storedTokenPresent: Boolean(account.encryptedAccessToken),
      tokenExpiresAt: account.tokenExpiresAt ? account.tokenExpiresAt.toISOString() : null,
      isExpired,
      hasRefreshToken,
      statusNote: tokenNote,
    },
    contentStatus: {
      valid: cleanTitle.length > 0 && cleanTitle.length <= 100 && cleanDesc.length <= 5000,
      characterCount: cleanDesc.length,
      tagCount: tags.length,
      limits: { maxCharacters: 5000, maxTags: 15 },
    },
  };
}

/* =====================================================================
 * 5. Full Preflight Coordinator
 * ===================================================================== */

export class PublishingPreflightService {
  /**
   * Runs complete preflight evaluation across video asset and all chosen target platforms.
   */
  public static async validatePreflight(params: {
    adminId: number;
    projectId: string;
    renderJobId: string;
    targets: PublishingTargetInput[];
  }): Promise<PublishingPreflightReport> {
    const { adminId, projectId, renderJobId, targets } = params;

    // 1. Validate Video Asset
    const videoResult = await validateVideoAssetForPublishing(projectId, renderJobId);

    // 2. Validate Platform Targets
    const targetResults: Record<string, PlatformPreflightResult> = {};

    for (const target of targets) {
      const key = `${target.platform}_${target.socialAccountId}`;

      // X platform is explicitly rejected
      if (target.platform === "X") {
        targetResults[key] = {
          platform: "X",
          socialAccountId: target.socialAccountId,
          valid: false,
          errors: [
            "Automatic publishing to X (Twitter) is currently deferred. Please use the manual sharing card in the Video Studio project editor.",
          ],
          warnings: [],
          tokenStatus: {
            storedTokenPresent: false,
            tokenExpiresAt: null,
            isExpired: false,
            hasRefreshToken: false,
            statusNote: "Automatic publishing deferred.",
          },
          contentStatus: { valid: false, characterCount: 0, tagCount: 0, limits: { maxCharacters: 280 } },
        };
        continue;
      }

      if (target.platform === "INSTAGRAM") {
        targetResults[key] = await validateInstagramPublishTarget(
          adminId,
          renderJobId,
          target.socialAccountId,
          target.content,
          videoResult,
          target.publishRequestId
        );
      } else if (target.platform === "FACEBOOK") {
        targetResults[key] = await validateFacebookPublishTarget(
          adminId,
          renderJobId,
          target.socialAccountId,
          target.content,
          videoResult,
          target.publishRequestId
        );
      } else if (target.platform === "YOUTUBE") {
        targetResults[key] = await validateYouTubePublishTarget(
          adminId,
          renderJobId,
          target.socialAccountId,
          target.content,
          videoResult,
          target.publishRequestId
        );
      }
    }

    const allTargetsValid =
      targets.length > 0 && Object.values(targetResults).every((t) => t.valid);

    return {
      overallValid: videoResult.valid && allTargetsValid,
      video: videoResult,
      targets: targetResults,
    };
  }
}
