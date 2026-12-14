import "server-only";

import fs from "fs";
import type { SocialMediaAccount } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { encryptToken, decryptToken } from "@/lib/security/encryption";
import { refreshYouTubeAccessToken } from "@/lib/security/google-oauth";
import {
  AmbiguousPublishError,
  PublishRetryableError,
  WorkerExecutionError,
  type PublishPlatformAdapter,
  type PublishContext,
  type PublishResult,
  type PreparedVideoAsset,
} from "../types";

/* =====================================================================
 * Custom Sanitizer & Error Types
 * ===================================================================== */

/**
 * Strips tokens, bearer headers, session URIs, and AWS/S3 signatures from strings.
 */
export function sanitizeLogMessage(input: string): string {
  if (!input) return "";
  return input
    .replace(/access_token=[^&"'\s]+/gi, "access_token=[REDACTED]")
    .replace(/bearer\s+[a-zA-Z0-9_\-\.]+/gi, "Bearer [REDACTED]")
    .replace(/upload_id=[^&"'\s]+/gi, "upload_id=[REDACTED]")
    .replace(/session_id=[^&"'\s]+/gi, "session_id=[REDACTED]")
    .replace(/X-Amz-Signature=[^&"'\s]+/gi, "X-Amz-Signature=[REDACTED]")
    .replace(/X-Amz-Credential=[^&"'\s]+/gi, "X-Amz-Credential=[REDACTED]")
    .replace(/client_secret=[^&"'\s]+/gi, "client_secret=[REDACTED]")
    .replace(/refresh_token=[^&"'\s]+/gi, "refresh_token=[REDACTED]")
    .replace(
      /https:\/\/(?:www\.)?(?:googleapis\.com|youtube\.googleapis\.com)\/upload\/youtube\/v3\/videos\?[^\s"']+/gi,
      "[REDACTED_SESSION_URI]"
    );
}

export class YouTubePublishError extends WorkerExecutionError {
  public readonly platformErrorCode?: number;

  constructor(
    message: string,
    isRetryable = false,
    details?: unknown,
    platformErrorCode?: number
  ) {
    super(
      sanitizeLogMessage(message),
      isRetryable,
      details ? sanitizeLogMessage(typeof details === "string" ? details : JSON.stringify(details)) : undefined
    );
    this.name = "YouTubePublishError";
    this.platformErrorCode = platformErrorCode;
    Object.setPrototypeOf(this, YouTubePublishError.prototype);
  }
}

export class YouTubeTokenError extends YouTubePublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(
      `YouTube authentication error: ${message}. Reauthorization is required.`,
      false,
      undefined,
      platformErrorCode
    );
    this.name = "YouTubeTokenError";
    Object.setPrototypeOf(this, YouTubeTokenError.prototype);
  }
}

export class YouTubePermissionError extends YouTubePublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(
      `YouTube permission error: ${message}. Please verify https://www.googleapis.com/auth/youtube.upload scope.`,
      false,
      undefined,
      platformErrorCode
    );
    this.name = "YouTubePermissionError";
    Object.setPrototypeOf(this, YouTubePermissionError.prototype);
  }
}

export class YouTubeQuotaError extends YouTubePublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(`YouTube API quota exceeded: ${message}`, false, undefined, platformErrorCode);
    this.name = "YouTubeQuotaError";
    Object.setPrototypeOf(this, YouTubeQuotaError.prototype);
  }
}

export class YouTubeRateLimitError extends YouTubePublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(`YouTube API rate limit reached: ${message}`, true, undefined, platformErrorCode);
    this.name = "YouTubeRateLimitError";
    Object.setPrototypeOf(this, YouTubeRateLimitError.prototype);
  }
}

export class YouTubeVideoValidationError extends YouTubePublishError {
  constructor(message: string) {
    super(`YouTube video validation error: ${message}`, false);
    this.name = "YouTubeVideoValidationError";
    Object.setPrototypeOf(this, YouTubeVideoValidationError.prototype);
  }
}

export class YouTubeProcessingError extends YouTubePublishError {
  constructor(message: string, details?: unknown) {
    super(`YouTube video processing failed: ${message}`, false, details);
    this.name = "YouTubeProcessingError";
    Object.setPrototypeOf(this, YouTubeProcessingError.prototype);
  }
}

/* =====================================================================
 * Adapter Configuration Contract
 * ===================================================================== */

export interface YouTubeAdapterConfig {
  /** Chunk size in bytes for resumable upload (must be a multiple of 256 KB; default 1 MB = 1048576) */
  chunkSizeBytes?: number;
  /** Timeout for HTTP requests in milliseconds (default 30000 = 30s) */
  requestTimeoutMs?: number;
  /** Maximum retries for status query on transient server errors (default 3) */
  maxStatusRetries?: number;
  /** Interval in milliseconds between verification polling cycles (default 5000 ms) */
  processingPollIntervalMs?: number;
  /** Maximum duration in milliseconds to poll for processing completion in a single attempt (default 30000 ms) */
  maxProcessingWaitMs?: number;
  /** Optional custom fetch implementation for testing */
  fetchFn?: typeof fetch;
  /** Optional custom chunk reader function for testing */
  readFileChunkFn?: (filePath: string, start: number, end: number) => Promise<Buffer | Uint8Array>;
}

export interface VerifyVideoResult {
  item: any;
  uploadStatus: string;
  processingStatus: "succeeded" | "processing" | "failed" | "terminated" | string;
}

/**
 * REBX YouTube Video Publishing Adapter (Phase 3C Step 2 — Audited Compliance)
 *
 * Implements the official Google YouTube Data API v3 Resumable Upload protocol:
 * 1. Ownership & Permission Pre-flight validation
 * 2. Proactive OAuth token refresh & database persistence
 * 3. Video asset & snapshot metadata validation (title <= 100, description <= 5000, tags <= 500, explicit privacy)
 * 4. Explicit selfDeclaredMadeForKids handling (omitted if not specified; never defaulted or inferred)
 * 5. Resumable upload initialization with Stage A dispatch marker & secure session URI validation
 * 6. Immediate upload session URI encryption & attempt session persistence
 * 7. Chunked video transfer with HTTP 308 (Resume Incomplete) handling & status check recovery
 * 8. Post-upload verification strictly separating uploadStatus ("uploaded") from processingStatus ("succeeded", "processing", "failed")
 * 9. Preservation of video ID in session when processing remains underway, allowing safe recovery on next execution without re-uploading
 * 10. Return canonical published URL: https://www.youtube.com/watch?v={videoId} only when processing succeeds
 */
export class YouTubePublishAdapter implements PublishPlatformAdapter {
  public readonly platform = "YOUTUBE" as const;

  private readonly chunkSizeBytes: number;
  private readonly requestTimeoutMs: number;
  private readonly maxStatusRetries: number;
  private readonly processingPollIntervalMs: number;
  private readonly maxProcessingWaitMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly readFileChunkFn?: (
    filePath: string,
    start: number,
    end: number
  ) => Promise<Buffer | Uint8Array>;

  constructor(config?: YouTubeAdapterConfig) {
    this.chunkSizeBytes = config?.chunkSizeBytes ?? 1024 * 1024; // 1 MB default
    this.requestTimeoutMs = config?.requestTimeoutMs ?? 30000;
    this.maxStatusRetries = config?.maxStatusRetries ?? 3;
    this.processingPollIntervalMs = config?.processingPollIntervalMs ?? 5000;
    this.maxProcessingWaitMs = config?.maxProcessingWaitMs ?? 30000;
    this.fetchFn = config?.fetchFn || fetch;
    this.readFileChunkFn = config?.readFileChunkFn;
  }

  /**
   * Pre-flight account validation before claiming or publishing.
   */
  public async validateAccount(account: SocialMediaAccount): Promise<void> {
    if (account.platform !== "YOUTUBE") {
      throw new YouTubePublishError(
        `Invalid account platform: expected "YOUTUBE", got "${account.platform}".`,
        false
      );
    }

    if (account.status !== "CONNECTED") {
      throw new YouTubePublishError(
        `YouTube account "${account.platformAccountName || account.id}" is not CONNECTED (status: ${account.status}).`,
        false
      );
    }

    if (!account.platformAccountId || !account.platformAccountId.trim()) {
      throw new YouTubePublishError(
        `YouTube account "${account.id}" is missing a valid platformAccountId (channel ID).`,
        false
      );
    }

    if (account.scopes) {
      const scopeStr =
        typeof account.scopes === "string" ? account.scopes : JSON.stringify(account.scopes);
      const hasUploadScope =
        scopeStr.includes("youtube.upload") ||
        scopeStr.includes("https://www.googleapis.com/auth/youtube.upload");
      if (!hasUploadScope) {
        throw new YouTubePermissionError(
          "Account missing required permission: https://www.googleapis.com/auth/youtube.upload"
        );
      }
    }
  }

  /**
   * Executes the full YouTube video publishing workflow.
   */
  public async publish(context: PublishContext): Promise<PublishResult> {
    const { job, account, asset, signal } = context;

    // 1. Ownership & Pre-flight Validation
    if (job.initiatedByAdminId !== account.connectedByAdminId) {
      throw new YouTubePublishError(
        `Unauthorized: Administrator ID ${job.initiatedByAdminId} does not own connected account "${account.id}".`,
        false
      );
    }

    await this.validateAccount(account);

    let accessToken = context.decryptedAccessToken;
    if (!accessToken || !accessToken.trim()) {
      throw new YouTubeTokenError("Decrypted YouTube access token is empty.");
    }

    // 2. Proactive Token Refresh if expired or expiring within 5 minutes
    const isExpired =
      account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() <= Date.now();
    const isExpiringSoon =
      account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() - Date.now() < 300000;

    if (isExpired || isExpiringSoon) {
      if (!account.encryptedRefreshToken) {
        throw new YouTubeTokenError(
          "No refresh token found for this YouTube account. Reauthorization is required."
        );
      }

      try {
        const currentRefreshToken = decryptToken(account.encryptedRefreshToken);
        const {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          expiresInSeconds,
        } = await refreshYouTubeAccessToken(currentRefreshToken);

        accessToken = newAccessToken;
        const newEncryptedAccessToken = encryptToken(newAccessToken);
        const newEncryptedRefreshToken = newRefreshToken
          ? encryptToken(newRefreshToken)
          : account.encryptedRefreshToken;
        const newExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

        await prisma.socialMediaAccount.update({
          where: { id: account.id },
          data: {
            encryptedAccessToken: newEncryptedAccessToken,
            encryptedRefreshToken: newEncryptedRefreshToken,
            tokenExpiresAt: newExpiresAt,
            status: "CONNECTED",
          },
        });
      } catch (refreshErr) {
        const msg = refreshErr instanceof Error ? refreshErr.message : String(refreshErr);
        if (
          isExpired ||
          msg.toLowerCase().includes("reauthorization") ||
          msg.toLowerCase().includes("invalid_grant") ||
          msg.toLowerCase().includes("revoked") ||
          msg.toLowerCase().includes("expired")
        ) {
          throw new YouTubeTokenError(msg);
        }
      }
    }

    const officialChannelId = account.platformAccountId!.trim();

    // 3. Video Asset Validation & Sizing
    if (asset.format !== "mp4") {
      throw new YouTubeVideoValidationError(
        `YouTube video upload requires MP4 format. Found "${asset.format}".`
      );
    }

    const videoSizeBytes = await this.resolveVideoSize(asset, signal);
    if (!videoSizeBytes || videoSizeBytes <= 0) {
      throw new YouTubeVideoValidationError(
        `Invalid video file size (${videoSizeBytes} bytes). Video file must be non-empty.`
      );
    }

    // 4. Content Metadata Validation
    const snapshot = (job.contentSnapshot && typeof job.contentSnapshot === "object"
      ? job.contentSnapshot
      : {}) as Record<string, unknown>;

    const title = (
      typeof snapshot.title === "string" && snapshot.title.trim()
        ? snapshot.title.trim()
        : typeof snapshot.caption === "string" && snapshot.caption.trim()
        ? snapshot.caption.trim()
        : ""
    ).trim();

    if (!title) {
      throw new YouTubeVideoValidationError("Video title is required for YouTube upload.");
    }

    if (title.length > 100) {
      throw new YouTubeVideoValidationError(
        `YouTube video title cannot exceed 100 characters (found ${title.length}).`
      );
    }

    const rawDesc =
      typeof snapshot.description === "string" && snapshot.description.trim()
        ? snapshot.description
        : typeof (snapshot.extraOptions as any)?.description === "string" &&
          (snapshot.extraOptions as any).description.trim()
        ? (snapshot.extraOptions as any).description
        : typeof snapshot.caption === "string"
        ? snapshot.caption
        : "";
    const baseDescription = rawDesc.trim();

    if (baseDescription.length > 5000) {
      throw new YouTubeVideoValidationError(
        `YouTube video description cannot exceed 5000 characters (found ${baseDescription.length}).`
      );
    }

    const rawTags = Array.isArray(snapshot.tags) ? snapshot.tags : [];
    const tags = rawTags
      .filter((t) => typeof t === "string" && t.trim())
      .map((t) => (t as string).trim());
    const combinedTagsLength = tags.join(",").length;

    if (combinedTagsLength > 500) {
      throw new YouTubeVideoValidationError(
        `Combined YouTube video tags cannot exceed 500 characters (found ${combinedTagsLength}).`
      );
    }

    // Format tags as hashtags and combine with exactly one empty line (\n\n)
    let description = baseDescription;
    if (tags.length > 0) {
      const hashtags = Array.from(
        new Set(
          tags.map((t) => {
            const clean = t.replace(/^#+/, "").trim();
            if (!clean) return "";
            return clean
              .split(/[\s\-_]+/)
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join("");
          }).filter(Boolean)
        )
      )
        .map((tag) => `#${tag}`)
        .join(" ");

      if (hashtags) {
        if (baseDescription && !baseDescription.includes(hashtags)) {
          description = `${baseDescription}\n\n${hashtags}`;
        } else if (!baseDescription) {
          description = hashtags;
        }
      }
    }

    // Ensure combined description stays within YouTube's 5000 character limit
    if (description.length > 5000) {
      description = description.slice(0, 5000);
    }

    const categoryId =
      typeof snapshot.categoryId === "string" && snapshot.categoryId.trim()
        ? snapshot.categoryId.trim()
        : "22"; // 22: People & Blogs

    // Privacy status: must be explicit. Default safely to "private" if unspecified.
    let privacyStatus: "public" | "unlisted" | "private" = "private";
    const rawPrivacy =
      snapshot.privacyStatus || snapshot.privacy || (snapshot.extraOptions as any)?.privacyStatus;

    if (typeof rawPrivacy === "string" && rawPrivacy.trim()) {
      const lower = rawPrivacy.trim().toLowerCase();
      if (lower === "public" || lower === "unlisted" || lower === "private") {
        privacyStatus = lower as "public" | "unlisted" | "private";
      } else {
        throw new YouTubeVideoValidationError(
          `Invalid privacy status: "${rawPrivacy}". Expected "public", "unlisted", or "private".`
        );
      }
    }

    // Explicit Made for Kids: pass only when an explicit boolean exists; never default or infer
    let selfDeclaredMadeForKids: boolean | undefined = undefined;
    if (typeof snapshot.selfDeclaredMadeForKids === "boolean") {
      selfDeclaredMadeForKids = snapshot.selfDeclaredMadeForKids;
    } else if (typeof (snapshot.extraOptions as any)?.selfDeclaredMadeForKids === "boolean") {
      selfDeclaredMadeForKids = (snapshot.extraOptions as any).selfDeclaredMadeForKids;
    }

    // 5. Check if video was ALREADY uploaded (Recovery after upload completion / processing retry)
    let parsedSession: Record<string, any> | null = null;
    if (context.attempt.encryptedSessionData) {
      try {
        const raw = decryptToken(context.attempt.encryptedSessionData);
        parsedSession = JSON.parse(raw);
      } catch {
        parsedSession = null;
      }
    }

    let existingVideoId =
      (context.attempt.platformExternalId && context.attempt.platformExternalId.trim()) ||
      (parsedSession?.videoId && typeof parsedSession.videoId === "string"
        ? parsedSession.videoId.trim()
        : null);

    // If current attempt doesn't have it, look up previous attempts for this job (cross-attempt retry / recovery)
    if (!existingVideoId && context.attempt.attemptNumber > 1) {
      try {
        const previousAttempt = await prisma.socialPublishAttempt.findFirst({
          where: {
            jobId: job.id,
            platformExternalId: { not: null },
          },
          orderBy: { attemptNumber: "desc" },
        });

        if (previousAttempt?.platformExternalId && previousAttempt.platformExternalId.trim()) {
          existingVideoId = previousAttempt.platformExternalId.trim();
        }

        if (!parsedSession && previousAttempt?.encryptedSessionData) {
          try {
            const rawPrev = decryptToken(previousAttempt.encryptedSessionData);
            parsedSession = JSON.parse(rawPrev);
          } catch {
            // ignore
          }
        }
      } catch {
        // Fall back gracefully if database is not reachable in tests
      }
    }

    if (existingVideoId) {
      // The video ID is already known! Never create a new upload or upload bytes again.
      // Reconcile and verify processing status directly.
      await context.recordSession(existingVideoId, {
        sessionUri: parsedSession?.sessionUri || null,
        videoId: existingVideoId,
        uploadedBytes: videoSizeBytes,
        processingStatus: parsedSession?.processingStatus || "processing",
        recoveredFromAttempt: true,
      });

      return await this.verifyAndComplete(existingVideoId, {
        officialChannelId,
        privacyStatus,
        title,
        accessToken,
        signal,
        context,
        sessionUri: parsedSession?.sessionUri,
        videoSizeBytes,
      });
    }

    // 6. Resumable Upload Session: Check existing upload session or initialize new
    let sessionUri: string | null = null;
    let initialUploadedBytes = 0;

    if (parsedSession && typeof parsedSession.sessionUri === "string" && parsedSession.sessionUri.trim()) {
      this.validateSessionUri(parsedSession.sessionUri.trim());
      sessionUri = parsedSession.sessionUri.trim();
    }

    // If current attempt has no sessionUri, look up previous attempts
    if (!sessionUri && context.attempt.attemptNumber > 1) {
      try {
        const previousSessionAttempt = await prisma.socialPublishAttempt.findFirst({
          where: {
            jobId: job.id,
            encryptedSessionData: { not: null },
          },
          orderBy: { attemptNumber: "desc" },
        });

        if (previousSessionAttempt?.encryptedSessionData) {
          const rawPrev = decryptToken(previousSessionAttempt.encryptedSessionData);
          const parsed = JSON.parse(rawPrev);
          if (parsed && typeof parsed.sessionUri === "string" && parsed.sessionUri.trim()) {
            this.validateSessionUri(parsed.sessionUri.trim());
            sessionUri = parsed.sessionUri.trim();
          }
        }
      } catch {
        // ignore
      }
    }

    if (sessionUri) {
      // Query status of existing upload session to avoid duplicate creation
      try {
        const status = await this.queryUploadStatus(sessionUri, videoSizeBytes, signal);
        if (status.isComplete && status.videoId) {
          // Upload was already finished! Proceed directly to verification
          return await this.verifyAndComplete(status.videoId, {
            officialChannelId,
            privacyStatus,
            title,
            accessToken,
            signal,
            context,
            sessionUri,
            videoSizeBytes,
          });
        }
        initialUploadedBytes = status.uploadedBytes;
      } catch (statusErr) {
        if (signal.aborted) throw statusErr;
        // If session expired or invalid (HTTP 404 / 410), reset sessionUri to initialize fresh
        const msg = statusErr instanceof Error ? statusErr.message : String(statusErr);
        if (msg.includes("404") || msg.includes("410") || msg.includes("expired")) {
          sessionUri = null;
        } else {
          // Inconclusive status query on existing session: throw ambiguous outcome to prevent duplicate
          throw new AmbiguousPublishError(
            `Failed to query status of existing YouTube upload session: ${msg}`,
            { sessionUri }
          );
        }
      }
    }

    if (!sessionUri) {
      // Step B: Initialize Resumable Upload
      await context.updateProgress(10, "INITIALIZING_RESUMABLE_UPLOAD");
      if (signal.aborted) throw new Error("Job aborted before upload initialization");

      // CRITICAL: Stage A External Dispatch Intent Marker
      await context.recordDispatch("YOUTUBE_RESUMABLE_UPLOAD_INIT");

      sessionUri = await this.initializeResumableUpload({
        accessToken,
        videoSizeBytes,
        title,
        description,
        tags,
        categoryId,
        privacyStatus,
        selfDeclaredMadeForKids,
        signal,
      });

      this.validateSessionUri(sessionUri);

      // Step C: Persist upload session URI immediately in encrypted attempt session
      await context.recordSession(null, {
        sessionUri,
        videoSizeBytes,
        uploadedBytes: 0,
        title,
        privacyStatus,
        createdAt: new Date().toISOString(),
      });
    }

    // Step D: Transfer Video Chunks
    await context.updateProgress(20, "UPLOADING_VIDEO_CHUNKS");
    const videoId = await this.transferVideoChunks({
      sessionUri,
      videoSizeBytes,
      initialUploadedBytes,
      asset,
      signal,
      context,
    });

    // Step E & F: Complete & Verify Upload
    return await this.verifyAndComplete(videoId, {
      officialChannelId,
      privacyStatus,
      title,
      accessToken,
      signal,
      context,
      sessionUri,
      videoSizeBytes,
    });
  }

  /**
   * Step B: Calls POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet,status
   * to initiate the resumable upload session.
   */
  private async initializeResumableUpload(params: {
    accessToken: string;
    videoSizeBytes: number;
    title: string;
    description: string;
    tags: string[];
    categoryId: string;
    privacyStatus: string;
    selfDeclaredMadeForKids?: boolean;
    signal: AbortSignal;
  }): Promise<string> {
    const url =
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";

    const statusObj: Record<string, unknown> = {
      privacyStatus: params.privacyStatus,
      embeddable: true,
    };

    // Only set selfDeclaredMadeForKids if an explicit boolean was provided
    if (typeof params.selfDeclaredMadeForKids === "boolean") {
      statusObj.selfDeclaredMadeForKids = params.selfDeclaredMadeForKids;
    }

    const requestBody = {
      snippet: {
        title: params.title,
        description: params.description,
        tags: params.tags,
        categoryId: params.categoryId,
      },
      status: statusObj,
    };

    let res: Response;
    try {
      res = await this.fetchWithTimeout(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(params.videoSizeBytes),
          "X-Upload-Content-Type": "video/mp4",
        },
        body: JSON.stringify(requestBody),
        signal: params.signal,
      });
    } catch (err) {
      if (params.signal.aborted) throw err;
      throw new PublishRetryableError(
        `Network error during YouTube upload initialization: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    let data: any = {};
    if (!res.ok) {
      try {
        data = await res.json();
      } catch {
        // Fallback to text status
      }
      this.classifyGoogleApiError(data, res.status, "upload_initialization");
    }

    const locationHeader = res.headers.get("location") || res.headers.get("Location");
    if (!locationHeader || !locationHeader.trim()) {
      throw new YouTubePublishError(
        "YouTube upload initialization did not return a session URI in Location header.",
        false
      );
    }

    return locationHeader.trim();
  }

  /**
   * Validates that an upload session URI is valid HTTPS, targets trusted Google endpoints,
   * contains no userinfo credentials, and does not use unexpected non-standard ports.
   */
  public validateSessionUri(sessionUri: string): void {
    if (!sessionUri || typeof sessionUri !== "string" || !sessionUri.trim()) {
      throw new YouTubePublishError("Missing upload session URI.", false);
    }

    let parsed: URL;
    try {
      parsed = new URL(sessionUri.trim());
    } catch {
      throw new YouTubePublishError("Invalid upload session URI syntax.", false);
    }

    // 1. Mandatory HTTPS protocol
    if (parsed.protocol !== "https:") {
      throw new YouTubePublishError(
        `Unsafe upload session URI protocol: "${parsed.protocol}". Expected "https:".`,
        false
      );
    }

    // 2. Reject userinfo credentials (e.g. user:pass@...)
    if (parsed.username || parsed.password) {
      throw new YouTubePublishError(
        "Unsafe upload session URI: userinfo credentials are not allowed.",
        false
      );
    }

    // 3. Reject unexpected non-standard ports
    if (parsed.port && parsed.port !== "443") {
      throw new YouTubePublishError(
        `Unsafe upload session URI: unexpected port "${parsed.port}". Expected default HTTPS port (443).`,
        false
      );
    }

    // 4. Boundary-checked Google API domain validation
    const host = parsed.hostname.toLowerCase();
    const isGoogleApiDomain =
      host === "googleapis.com" ||
      /^[a-zA-Z0-9-]+\.googleapis\.com$/.test(host) ||
      /^[a-zA-Z0-9-]+\.[a-zA-Z0-9-]+\.googleapis\.com$/.test(host);

    if (!isGoogleApiDomain) {
      throw new YouTubePublishError(
        `Unsafe upload session URI host: "${host}". Expected googleapis.com or its subdomains.`,
        false
      );
    }
  }

  /**
   * Step D: Loops through video chunks, uploading via PUT to the resumable session URI.
   * Handles HTTP 308 (Resume Incomplete), Retry-After, and network recovery.
   */
  private async transferVideoChunks(params: {
    sessionUri: string;
    videoSizeBytes: number;
    initialUploadedBytes: number;
    asset: PreparedVideoAsset;
    signal: AbortSignal;
    context: PublishContext;
  }): Promise<string> {
    const { sessionUri, videoSizeBytes, asset, signal, context } = params;
    let currentUploadedBytes = params.initialUploadedBytes;

    while (currentUploadedBytes < videoSizeBytes) {
      if (signal.aborted) {
        throw new Error("Job aborted during YouTube video chunk transfer");
      }

      const start = currentUploadedBytes;
      const end = Math.min(start + this.chunkSizeBytes, videoSizeBytes);
      const chunkLength = end - start;

      const chunkBuffer = await this.readChunkData(asset, start, end, signal);

      let res: Response;
      try {
        res = await this.fetchWithTimeout(sessionUri, {
          method: "PUT",
          headers: {
            "Content-Range": `bytes ${start}-${end - 1}/${videoSizeBytes}`,
            "Content-Length": String(chunkLength),
            "Content-Type": "video/mp4",
          },
          body: chunkBuffer as unknown as BodyInit,
          signal,
        });
      } catch (err) {
        if (signal.aborted) throw err;

        // Network failure during chunk PUT: Query upload status before assuming anything
        try {
          const recovery = await this.queryUploadStatus(sessionUri, videoSizeBytes, signal);
          if (recovery.isComplete && recovery.videoId) {
            await context.recordSession(recovery.videoId, {
              sessionUri,
              videoId: recovery.videoId,
              uploadedBytes: videoSizeBytes,
            });
            return recovery.videoId;
          }
          currentUploadedBytes = recovery.uploadedBytes;
          await context.recordSession(null, {
            sessionUri,
            videoSizeBytes,
            uploadedBytes: currentUploadedBytes,
          });
          continue;
        } catch (statusErr) {
          if (signal.aborted) throw statusErr;
          throw new AmbiguousPublishError(
            `Network error occurred during YouTube video chunk upload (${start}-${end - 1}) and status recovery query failed: ${
              statusErr instanceof Error ? statusErr.message : String(statusErr)
            }`,
            { sessionUri, lastConfirmedByte: currentUploadedBytes }
          );
        }
      }

      // Check HTTP 308 Resume Incomplete
      if (res.status === 308) {
        const rangeHeader = res.headers.get("range") || res.headers.get("Range");
        if (rangeHeader) {
          const match = rangeHeader.match(/bytes=0-(\d+)/);
          if (match) {
            currentUploadedBytes = parseInt(match[1], 10) + 1;
          } else {
            // Unparseable range: reset confirmed byte to zero
            currentUploadedBytes = 0;
          }
        } else {
          // A 308 response without a Range header indicates 0 bytes confirmed by Google
          currentUploadedBytes = 0;
        }

        const progressPct =
          20 + Math.min(60, Math.floor((currentUploadedBytes / videoSizeBytes) * 60));
        await context.updateProgress(progressPct, "UPLOADING_VIDEO_CHUNKS");

        await context.recordSession(null, {
          sessionUri,
          videoSizeBytes,
          uploadedBytes: currentUploadedBytes,
        });
        continue;
      }

      // Check HTTP 200 or 201 Created (Upload Finished)
      if (res.status === 200 || res.status === 201) {
        let data: any;
        try {
          data = await res.json();
        } catch {
          throw new AmbiguousPublishError(
            "YouTube chunk upload returned success but response body could not be parsed.",
            { sessionUri, status: res.status }
          );
        }

        const videoId = data?.id;
        if (!videoId || typeof videoId !== "string" || !videoId.trim()) {
          throw new YouTubePublishError(
            "YouTube upload completed but response did not contain a valid video ID.",
            false,
            data
          );
        }

        const confirmedVideoId = videoId.trim();
        await context.recordSession(confirmedVideoId, {
          sessionUri,
          videoId: confirmedVideoId,
          uploadedBytes: videoSizeBytes,
        });

        return confirmedVideoId;
      }

      // Handle transient server errors (5xx) with Retry-After
      if (res.status >= 500 && res.status < 600) {
        const retryAfterHeader = res.headers.get("retry-after") || res.headers.get("Retry-After");
        const retryAfterSeconds = retryAfterHeader ? parseInt(retryAfterHeader, 10) || 1 : 1;

        await this.sleep(Math.min(retryAfterSeconds * 1000, 10000), signal);

        // Query status after wait to determine confirmed byte range
        try {
          const recovery = await this.queryUploadStatus(sessionUri, videoSizeBytes, signal);
          if (recovery.isComplete && recovery.videoId) {
            await context.recordSession(recovery.videoId, {
              sessionUri,
              videoId: recovery.videoId,
              uploadedBytes: videoSizeBytes,
            });
            return recovery.videoId;
          }
          currentUploadedBytes = recovery.uploadedBytes;
          await context.recordSession(null, {
            sessionUri,
            videoSizeBytes,
            uploadedBytes: currentUploadedBytes,
          });
          continue;
        } catch (statusErr) {
          if (signal.aborted) throw statusErr;
          throw new PublishRetryableError(
            `Transient server error (HTTP ${res.status}) on YouTube chunk upload, and status recovery query failed: ${
              statusErr instanceof Error ? statusErr.message : String(statusErr)
            }`
          );
        }
      }

      // Classify other error responses (4xx)
      let errorData: any = {};
      try {
        errorData = await res.json();
      } catch {
        // Fallback to generic status
      }
      this.classifyGoogleApiError(errorData, res.status, "chunk_upload");
    }

    // Final safety check: if loop terminates without videoId, query final status
    const finalStatus = await this.queryUploadStatus(sessionUri, videoSizeBytes, signal);
    if (finalStatus.isComplete && finalStatus.videoId) {
      return finalStatus.videoId;
    }

    throw new AmbiguousPublishError(
      "YouTube chunk upload loop completed all bytes but video ID was not obtained.",
      { sessionUri, videoSizeBytes, currentUploadedBytes }
    );
  }

  /**
   * Queries the current upload status on an existing resumable session URI.
   * `PUT {sessionUri}` with `Content-Range: bytes * / {totalBytes}` and `Content-Length: 0`.
   */
  public async queryUploadStatus(
    sessionUri: string,
    totalBytes: number,
    signal: AbortSignal
  ): Promise<{ isComplete: boolean; videoId?: string; uploadedBytes: number }> {
    let res: Response;
    try {
      res = await this.fetchWithTimeout(sessionUri, {
        method: "PUT",
        headers: {
          "Content-Range": `bytes */${totalBytes}`,
          "Content-Length": "0",
        },
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new Error(`Failed to query YouTube upload status: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (res.status === 308) {
      const rangeHeader = res.headers.get("range") || res.headers.get("Range");
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=0-(\d+)/);
        if (match) {
          return { isComplete: false, uploadedBytes: parseInt(match[1], 10) + 1 };
        }
      }
      // 308 without Range header: 0 bytes confirmed uploaded
      return { isComplete: false, uploadedBytes: 0 };
    }

    if (res.status === 200 || res.status === 201) {
      const data = await res.json();
      const videoId = data?.id;
      if (videoId && typeof videoId === "string" && videoId.trim()) {
        return { isComplete: true, videoId: videoId.trim(), uploadedBytes: totalBytes };
      }
      throw new Error("Upload completed on status query but video ID was not returned.");
    }

    if (res.status === 404 || res.status === 410) {
      throw new Error(`YouTube upload session has expired or is invalid (HTTP ${res.status}).`);
    }

    let errorData: any = {};
    try {
      errorData = await res.json();
    } catch {
      // Ignore
    }
    this.classifyGoogleApiError(errorData, res.status, "status_query");
  }

  /**
   * Step E & F: Verifies uploaded video via YouTube Data API and constructs final PublishResult.
   * Strictly separates uploadStatus from processingStatus.
   * Only transitions to 100% PUBLISHED when processing has succeeded.
   */
  private async verifyAndComplete(
    videoId: string,
    params: {
      officialChannelId: string;
      privacyStatus: string;
      title: string;
      accessToken: string;
      signal: AbortSignal;
      context: PublishContext;
      sessionUri?: string | null;
      videoSizeBytes?: number;
    }
  ): Promise<PublishResult> {
    const {
      officialChannelId,
      privacyStatus,
      title,
      accessToken,
      signal,
      context,
      sessionUri,
      videoSizeBytes,
    } = params;

    await context.updateProgress(85, "VERIFYING_PUBLICATION");

    const startTime = Date.now();
    let verified: VerifyVideoResult;

    while (true) {
      if (signal.aborted) {
        throw new Error("Job aborted during YouTube video verification");
      }

      verified = await this.verifyVideo({
        videoId,
        expectedChannelId: officialChannelId,
        expectedPrivacy: privacyStatus,
        accessToken,
        signal,
      });

      if (verified.processingStatus === "succeeded") {
        break; // Processing complete! Ready to publish
      }

      // Processing is still underway
      const elapsed = Date.now() - startTime;
      if (elapsed >= this.maxProcessingWaitMs) {
        // Preserving video ID in session for next execution
        await context.recordSession(videoId, {
          sessionUri: sessionUri || null,
          videoId,
          uploadedBytes: videoSizeBytes,
          processingStatus: "processing",
          lastCheckedAt: new Date().toISOString(),
        });

        // Do NOT mark as 100% PUBLISHED prematurely. Throw PublishRetryableError so worker retries safely.
        throw new PublishRetryableError(
          `YouTube video "${videoId}" is still processing (status: ${verified.processingStatus}). Preserved video ID for verification on next attempt.`,
          { videoId, processingStatus: verified.processingStatus }
        );
      }

      await context.updateProgress(90, "PROCESSING_VIDEO");
      await this.sleep(this.processingPollIntervalMs, signal);
    }

    // Only transition to PUBLISHED when processing has succeeded!
    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    await context.updateProgress(100, "PUBLISHED");

    return {
      platformPostId: videoId,
      publishedUrl: canonicalUrl,
      metadata: {
        videoId,
        channelId: verified.item.snippet?.channelId || officialChannelId,
        title: verified.item.snippet?.title || title,
        privacyStatus: verified.item.status?.privacyStatus || privacyStatus,
        uploadStatus: verified.uploadStatus,
        processingStatus: verified.processingStatus,
        publishedAt: new Date().toISOString(),
      },
    };
  }

  /**
   * Step F: Calls GET https://www.googleapis.com/youtube/v3/videos?part=id,status,processingDetails,snippet&id={videoId}
   * Verifies channel ownership, privacy, uploadStatus, and processingDetails.processingStatus.
   */
  private async verifyVideo(params: {
    videoId: string;
    expectedChannelId: string;
    expectedPrivacy: string;
    accessToken: string;
    signal: AbortSignal;
  }): Promise<VerifyVideoResult> {
    const { videoId, expectedChannelId, expectedPrivacy, accessToken, signal } = params;
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "id,status,processingDetails,snippet");
    url.searchParams.set("id", videoId);

    let res: Response;
    try {
      res = await this.fetchWithTimeout(url.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new AmbiguousPublishError(
        `Video was uploaded to YouTube with ID "${videoId}", but verification request failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
        { videoId, error: err instanceof Error ? err.message : String(err) }
      );
    }

    let data: any;
    try {
      data = await res.json();
    } catch {
      throw new AmbiguousPublishError(
        `Video was uploaded to YouTube with ID "${videoId}", but verification response could not be parsed.`,
        { videoId, status: res.status }
      );
    }

    if (!res.ok || data.error) {
      throw new AmbiguousPublishError(
        `Video was uploaded to YouTube with ID "${videoId}", but verification API returned error: ${
          data.error?.message || `HTTP ${res.status}`
        }`,
        { videoId, status: res.status, error: data.error }
      );
    }

    const items = data.items || [];
    if (items.length === 0) {
      throw new AmbiguousPublishError(
        `Video was uploaded to YouTube with ID "${videoId}", but was not found in verification query.`,
        { videoId }
      );
    }

    const item = items[0];
    const channelId = item.snippet?.channelId;
    if (channelId && expectedChannelId && channelId !== expectedChannelId) {
      throw new YouTubePublishError(
        `Official channel mismatch: Video "${videoId}" was uploaded to channel "${channelId}", but configured account channel is "${expectedChannelId}".`,
        false,
        { videoId, channelId, expectedChannelId }
      );
    }

    // 1. Check uploadStatus (uploaded, rejected, failed, deleted)
    const uploadStatus = (item.status?.uploadStatus || "").toLowerCase();
    if (uploadStatus === "failed" || uploadStatus === "rejected" || uploadStatus === "deleted") {
      const reason =
        item.status?.rejectionReason ||
        item.status?.failureReason ||
        `YouTube upload failed with uploadStatus "${uploadStatus}".`;
      throw new YouTubeProcessingError(reason, { videoId, uploadStatus, item });
    }

    // 2. Check processingDetails.processingStatus (succeeded, processing, failed, terminated)
    const processingStatus = (item.processingDetails?.processingStatus || "").toLowerCase();
    if (processingStatus === "failed" || processingStatus === "terminated") {
      const reason =
        item.processingDetails?.processingFailureReason ||
        `YouTube video processing failed with status "${processingStatus}".`;
      throw new YouTubeProcessingError(reason, { videoId, processingStatus, item });
    }

    return {
      item,
      uploadStatus,
      processingStatus: processingStatus || (uploadStatus === "uploaded" ? "processing" : "unknown"),
    };
  }

  /**
   * Reads video chunk data from the asset source (local file, remote presigned URL, or buffer).
   */
  private async readChunkData(
    asset: PreparedVideoAsset,
    start: number,
    end: number,
    signal: AbortSignal
  ): Promise<Buffer | Uint8Array> {
    if (this.readFileChunkFn && asset.localFilePath) {
      return this.readFileChunkFn(asset.localFilePath, start, end);
    }

    if ((asset as any).buffer && Buffer.isBuffer((asset as any).buffer)) {
      return (asset as any).buffer.subarray(start, end);
    }

    if (asset.localFilePath) {
      const fd = await fs.promises.open(asset.localFilePath, "r");
      try {
        const length = end - start;
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await fd.read(buffer, 0, length, start);
        return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
      } finally {
        await fd.close();
      }
    }

    if (asset.assetUrl) {
      const res = await this.fetchWithTimeout(asset.assetUrl, {
        method: "GET",
        headers: {
          Range: `bytes=${start}-${end - 1}`,
        },
        signal,
      });

      if (!res.ok && res.status !== 206) {
        throw new PublishRetryableError(
          `Failed to fetch video chunk from storage: HTTP ${res.status}`
        );
      }

      const arrayBuffer = await res.arrayBuffer();
      return Buffer.from(arrayBuffer);
    }

    throw new YouTubeVideoValidationError(
      "No valid video asset source (localFilePath or assetUrl) provided."
    );
  }

  /**
   * Resolves the exact byte size of the video asset.
   */
  private async resolveVideoSize(
    asset: PreparedVideoAsset,
    signal: AbortSignal
  ): Promise<number> {
    if (typeof asset.contentLengthBytes === "number" && asset.contentLengthBytes > 0) {
      return asset.contentLengthBytes;
    }

    if ((asset as any).buffer && Buffer.isBuffer((asset as any).buffer)) {
      return (asset as any).buffer.length;
    }

    if (asset.localFilePath) {
      try {
        const stat = await fs.promises.stat(asset.localFilePath);
        return stat.size;
      } catch (err) {
        throw new YouTubeVideoValidationError(
          `Local video asset file not found at "${asset.localFilePath}".`
        );
      }
    }

    if (asset.assetUrl) {
      try {
        // S3/Spaces presigned GetObject URLs are signed for GET, not HEAD.
        // Use a 1-byte GET Range request to read the exact total size from Content-Range.
        const rangeRes = await this.fetchWithTimeout(asset.assetUrl, {
          method: "GET",
          headers: { Range: "bytes=0-0" },
          signal,
        });
        if (rangeRes.status === 206) {
          const contentRange =
            rangeRes.headers.get("content-range") || rangeRes.headers.get("Content-Range");
          const match = contentRange?.match(/\/(\d+)$/);
          if (match) {
            const totalSize = parseInt(match[1], 10);
            if (totalSize > 0) return totalSize;
          }
        }
        if (rangeRes.ok) {
          const len =
            rangeRes.headers.get("content-length") || rangeRes.headers.get("Content-Length");
          if (len) {
            const parsed = parseInt(len, 10);
            if (parsed > 0) return parsed;
          }
        }

        // Fallback to HEAD for non-presigned public URLs
        const headRes = await this.fetchWithTimeout(asset.assetUrl, {
          method: "HEAD",
          signal,
        });
        if (headRes.ok) {
          const len =
            headRes.headers.get("content-length") || headRes.headers.get("Content-Length");
          if (len) {
            const parsed = parseInt(len, 10);
            if (parsed > 0) return parsed;
          }
        }
      } catch {
        // Fall through to error
      }
    }

    throw new YouTubeVideoValidationError(
      "Unable to determine video file size for YouTube upload."
    );
  }

  /**
   * Classifies Google YouTube API errors into standardized domain errors.
   */
  private classifyGoogleApiError(data: any, statusCode: number, phase: string): never {
    const errorObj = data?.error || {};
    const code = Number(errorObj.code || statusCode);
    const message = errorObj.message || `Google API error during ${phase} (HTTP ${statusCode})`;
    const errors: any[] = Array.isArray(errorObj.errors) ? errorObj.errors : [];
    const reason = String(errors[0]?.reason || "").toLowerCase();
    const lowerMessage = message.toLowerCase();

    // 1. Quota Exceeded (403 quotaExceeded, dailyLimitExceeded)
    if (
      reason === "quotaexceeded" ||
      reason === "dailylimitexceeded" ||
      lowerMessage.includes("quota")
    ) {
      throw new YouTubeQuotaError(message, code);
    }

    // 2. Token / Authentication Error (401 autherror, invalidcredentials)
    if (
      code === 401 ||
      reason === "autherror" ||
      reason === "invalidcredentials" ||
      lowerMessage.includes("invalid credentials") ||
      lowerMessage.includes("token expired") ||
      lowerMessage.includes("unauthorized")
    ) {
      throw new YouTubeTokenError(message, code);
    }

    // 3. Permission / Scope / Forbidden Error (403 forbidden, insufficientpermissions)
    if (
      code === 403 &&
      (reason === "forbidden" ||
        reason === "insufficientpermissions" ||
        reason === "accessnotconfigured" ||
        lowerMessage.includes("permission") ||
        lowerMessage.includes("forbidden"))
    ) {
      throw new YouTubePermissionError(message, code);
    }

    // 4. Rate Limit (429 ratelimitexceeded, userratelimitexceeded)
    if (
      code === 429 ||
      reason === "ratelimitexceeded" ||
      reason === "userratelimitexceeded" ||
      lowerMessage.includes("rate limit")
    ) {
      throw new YouTubeRateLimitError(message, code);
    }

    // 5. Temporary Google Server Errors (5xx)
    if (code >= 500 && code < 600) {
      throw new PublishRetryableError(
        `Google YouTube API temporary server error (${code}): ${message}`
      );
    }

    // 6. Generic or Video Validation Errors (400 Bad Request)
    if (code === 400) {
      throw new YouTubeVideoValidationError(`Google rejected request: ${message}`);
    }

    throw new YouTubePublishError(
      `YouTube API error during ${phase} (${reason || code}): ${message}`,
      false,
      data,
      code
    );
  }

  /**
   * Helper that executes fetch with a timeout controller and respects AbortSignal.
   */
  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort(), this.requestTimeoutMs);

    const onParentAbort = () => {
      timeoutController.abort();
    };

    if (init.signal) {
      init.signal.addEventListener("abort", onParentAbort);
    }

    try {
      return await this.fetchFn(url, {
        ...init,
        signal: timeoutController.signal,
      });
    } finally {
      clearTimeout(timeoutId);
      if (init.signal) {
        init.signal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  /**
   * Helper to sleep asynchronously while respecting AbortSignal.
   */
  private sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error("Aborted"));

      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, ms);

      const onAbort = () => {
        cleanup();
        reject(new Error("Aborted"));
      };

      const cleanup = () => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
      };

      if (signal) signal.addEventListener("abort", onAbort);
    });
  }
}
