import "server-only";

import fs from "fs";
import type { SocialMediaAccount } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptToken } from "@/lib/security/encryption";
import { getMetaConfig, DEFAULT_META_GRAPH_API_VERSION } from "@/lib/security/meta-oauth";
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
 * Validates that a permalink URL returned by Meta is a genuine, trusted Facebook URL.
 * Enforces:
 * - HTTPS only
 * - Trusted Facebook hostname (facebook.com, www.facebook.com, web.facebook.com, m.facebook.com, or fb.watch)
 * - Rejects spoofed domains like facebook.com.attacker.example or attacker.com
 * - No userinfo (no username or password in URL)
 * - Standard HTTPS port only (no unexpected ports like :8080)
 */
export function isValidFacebookPermalinkUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl.trim());

    // 1. HTTPS only
    if (parsed.protocol !== "https:") return false;

    // 2. No user credentials in the URL
    if (parsed.username || parsed.password) return false;

    // 3. No unexpected custom ports (must be empty or default 443)
    if (parsed.port && parsed.port !== "443") return false;

    // 4. Trusted Facebook hostname validation
    const hostname = parsed.hostname.toLowerCase();
    const trustedRootDomains = ["facebook.com", "fb.watch"];

    const isTrusted = trustedRootDomains.some(
      (root) => hostname === root || hostname.endsWith(`.${root}`)
    );
    if (!isTrusted) return false;

    // Guard against spoofed domains such as facebook.com.attacker.example
    const parts = hostname.split(".");
    if (parts.length < 2) return false;
    const rootDomain = parts.slice(-2).join(".");
    if (!trustedRootDomains.includes(rootDomain)) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Normalizes a permalink_url returned by Meta Graph API.
 * Meta often returns a relative path (e.g. "/{pageId}/videos/{videoId}/") for Page videos.
 * Prepends "https://www.facebook.com" for safe relative paths (rejecting "//" protocol-relative URLs),
 * then validates with isValidFacebookPermalinkUrl.
 */
export function normalizeFacebookPermalinkUrl(rawUrl: unknown): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate =
    trimmed.startsWith("/") && !trimmed.startsWith("//")
      ? `https://www.facebook.com${trimmed}`
      : trimmed;

  return isValidFacebookPermalinkUrl(candidate) ? candidate : null;
}

/**
 * Strips tokens, bearer headers, session IDs, and AWS/S3 signatures from strings.
 */
export function sanitizeLogMessage(input: string): string {
  if (!input) return "";
  return input
    .replace(/access_token=[^&"'\s]+/gi, "access_token=[REDACTED]")
    .replace(/bearer\s+[a-zA-Z0-9_\-\.]+/gi, "Bearer [REDACTED]")
    .replace(/upload_session_id=[^&"'\s]+/gi, "upload_session_id=[REDACTED]")
    .replace(/session_id=[^&"'\s]+/gi, "session_id=[REDACTED]")
    .replace(/X-Amz-Signature=[^&"'\s]+/gi, "X-Amz-Signature=[REDACTED]")
    .replace(/X-Amz-Credential=[^&"'\s]+/gi, "X-Amz-Credential=[REDACTED]")
    .replace(/client_secret=[^&"'\s]+/gi, "client_secret=[REDACTED]")
    .replace(/appsecret_proof=[^&"'\s]+/gi, "appsecret_proof=[REDACTED]");
}

export class FacebookPublishError extends WorkerExecutionError {
  public readonly platformErrorCode?: number;
  public readonly platformErrorSubcode?: number;

  constructor(
    message: string,
    isRetryable = false,
    details?: unknown,
    platformErrorCode?: number,
    platformErrorSubcode?: number
  ) {
    super(
      sanitizeLogMessage(message),
      isRetryable,
      details ? sanitizeLogMessage(typeof details === "string" ? details : JSON.stringify(details)) : undefined
    );
    this.name = "FacebookPublishError";
    this.platformErrorCode = platformErrorCode;
    this.platformErrorSubcode = platformErrorSubcode;
    Object.setPrototypeOf(this, FacebookPublishError.prototype);
  }
}

export class FacebookTokenError extends FacebookPublishError {
  constructor(message: string, platformErrorCode?: number, platformErrorSubcode?: number) {
    super(
      `Facebook authentication error: ${message}. Reauthorization is required.`,
      false,
      undefined,
      platformErrorCode,
      platformErrorSubcode
    );
    this.name = "FacebookTokenError";
    Object.setPrototypeOf(this, FacebookTokenError.prototype);
  }
}

export class FacebookPermissionError extends FacebookPublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(
      `Facebook permission error: ${message}. Please verify pages_manage_posts scope.`,
      false,
      undefined,
      platformErrorCode
    );
    this.name = "FacebookPermissionError";
    Object.setPrototypeOf(this, FacebookPermissionError.prototype);
  }
}

export class FacebookRateLimitError extends FacebookPublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(`Facebook API rate limit reached: ${message}`, true, undefined, platformErrorCode);
    this.name = "FacebookRateLimitError";
    Object.setPrototypeOf(this, FacebookRateLimitError.prototype);
  }
}

export class FacebookVideoValidationError extends FacebookPublishError {
  constructor(message: string) {
    super(`Facebook video validation error: ${message}`, false);
    this.name = "FacebookVideoValidationError";
    Object.setPrototypeOf(this, FacebookVideoValidationError.prototype);
  }
}

export class FacebookProcessingError extends FacebookPublishError {
  constructor(message: string, details?: unknown) {
    super(`Facebook video processing failed: ${message}`, false, details);
    this.name = "FacebookProcessingError";
    Object.setPrototypeOf(this, FacebookProcessingError.prototype);
  }
}

/* =====================================================================
 * Adapter Configuration Contract
 * ===================================================================== */

export interface FacebookAdapterConfig {
  apiVersion?: string;
  graphBaseUrl?: string;
  chunkSizeBytes?: number;
  requestTimeoutMs?: number;
  processingPollIntervalMs?: number;
  maxProcessingWaitMs?: number;
  maxStatusRetries?: number;
  fetchFn?: typeof fetch;
  readFileChunkFn?: (
    filePath: string,
    start: number,
    end: number
  ) => Promise<Buffer | Uint8Array>;
}

/**
 * REBX Facebook Page Video Publishing Adapter (Phase 3C Step 3)
 *
 * Implements the official Meta Graph API Resumable Video Upload workflow:
 * - Phase A: Start (`upload_phase=start`) -> upload_session_id, start_offset, end_offset
 * - Phase B: Transfer (`upload_phase=transfer`) -> multipart chunk transfer with offset tracking
 * - Phase C: Finish (`upload_phase=finish`) -> commit video with title and description
 * - Phase D: Verification & Processing Poll -> verify status, canonical permalink, handle processing-pending retry
 *
 * Enforces:
 * - Facebook Pages only (platformAccountId is Page ID)
 * - Strict ownership check: job.initiatedByAdminId === account.connectedByAdminId
 * - Single active lease & abort signal propagation
 * - Immediate session recording for cross-attempt recovery without duplicate uploads
 */
export class FacebookPublishAdapter implements PublishPlatformAdapter {
  public readonly platform = "FACEBOOK" as const;

  private readonly apiVersion: string;
  private readonly graphBaseUrl: string;
  private readonly chunkSizeBytes: number;
  private readonly requestTimeoutMs: number;
  private readonly processingPollIntervalMs: number;
  private readonly maxProcessingWaitMs: number;
  private readonly maxStatusRetries: number;
  private readonly fetchFn: typeof fetch;
  private readonly readFileChunkFn?: (
    filePath: string,
    start: number,
    end: number
  ) => Promise<Buffer | Uint8Array>;

  constructor(config?: FacebookAdapterConfig) {
    const metaConfig = getMetaConfig();
    this.apiVersion = config?.apiVersion ?? metaConfig.graphApiVersion ?? DEFAULT_META_GRAPH_API_VERSION;
    this.graphBaseUrl = (config?.graphBaseUrl ?? "https://graph.facebook.com").replace(/\/$/, "");
    this.chunkSizeBytes = config?.chunkSizeBytes ?? 1024 * 1024; // 1 MB default
    this.requestTimeoutMs = config?.requestTimeoutMs ?? 30000;
    this.processingPollIntervalMs = config?.processingPollIntervalMs ?? 5000;
    this.maxProcessingWaitMs = config?.maxProcessingWaitMs ?? 30000;
    this.maxStatusRetries = config?.maxStatusRetries ?? 3;
    this.fetchFn = config?.fetchFn || fetch;
    this.readFileChunkFn = config?.readFileChunkFn;
  }

  /**
   * Pre-flight account validation before claiming or publishing.
   */
  public async validateAccount(account: SocialMediaAccount): Promise<void> {
    if (account.platform !== "FACEBOOK") {
      throw new FacebookPublishError(
        `Invalid account platform: expected "FACEBOOK", got "${account.platform}".`,
        false
      );
    }

    if (account.status !== "CONNECTED") {
      throw new FacebookPublishError(
        `Facebook account "${account.platformAccountName || account.id}" is not CONNECTED (status: ${account.status}).`,
        false
      );
    }

    if (!account.platformAccountId || !account.platformAccountId.trim()) {
      throw new FacebookPublishError(
        `Facebook account "${account.id}" is missing a valid platformAccountId (Facebook Page ID).`,
        false
      );
    }

    // 1. Verify OAuth scope: pages_manage_posts is mandatory
    const scopeStr =
      typeof account.scopes === "string" ? account.scopes : JSON.stringify(account.scopes || "");
    if (!scopeStr.includes("pages_manage_posts")) {
      throw new FacebookPermissionError(
        "Account missing required Facebook OAuth scope: pages_manage_posts."
      );
    }

    // 2. Verify Page task: CREATE_CONTENT is mandatory
    // (MANAGE alone, moderation tasks, or missing task info does NOT satisfy video publishing requirements)
    if (!account.metadata || typeof account.metadata !== "object") {
      throw new FacebookPermissionError(
        "Account missing verified Facebook Page task information. Re-connecting the Page is required to verify the CREATE_CONTENT task."
      );
    }

    const meta = account.metadata as Record<string, unknown>;
    const tasks = Array.isArray(meta.tasks) ? (meta.tasks as string[]) : [];

    if (tasks.length === 0) {
      throw new FacebookPermissionError(
        "Account missing verified Facebook Page tasks. Re-connecting the Page is required to verify the CREATE_CONTENT task."
      );
    }

    if (!tasks.includes("CREATE_CONTENT")) {
      throw new FacebookPermissionError(
        "Account lacks required Facebook Page task: CREATE_CONTENT. MANAGE alone or moderation tasks do not satisfy video publishing requirements."
      );
    }
  }

  /**
   * Executes the full Facebook Page Video publishing workflow.
   */
  public async publish(context: PublishContext): Promise<PublishResult> {
    const { job, account, asset, signal } = context;

    // 1. Ownership & Pre-flight Validation
    if (job.initiatedByAdminId !== account.connectedByAdminId) {
      throw new FacebookPublishError(
        `Unauthorized: Administrator ID ${job.initiatedByAdminId} does not own connected account "${account.id}".`,
        false
      );
    }

    await this.validateAccount(account);

    const accessToken = context.decryptedAccessToken;
    if (!accessToken || !accessToken.trim()) {
      throw new FacebookTokenError("Decrypted Facebook Page access token is empty.");
    }

    const pageId = account.platformAccountId!.trim();

    // 2. Video Asset Validation & Sizing
    if (asset.format !== "mp4") {
      throw new FacebookVideoValidationError(
        `Facebook video upload requires MP4 format. Found "${asset.format}".`
      );
    }

    const videoSizeBytes = await this.resolveVideoSize(asset, signal);
    if (!videoSizeBytes || videoSizeBytes <= 0) {
      throw new FacebookVideoValidationError(
        `Invalid video file size (${videoSizeBytes} bytes). Video file must be non-empty.`
      );
    }

    // 3. Content Metadata Preparation
    const snapshot = (job.contentSnapshot && typeof job.contentSnapshot === "object"
      ? job.contentSnapshot
      : {}) as Record<string, unknown>;

    const extraOptions = (
      snapshot.extraOptions && typeof snapshot.extraOptions === "object"
        ? snapshot.extraOptions
        : {}
    ) as Record<string, unknown>;

    const title = (
      typeof snapshot.title === "string" && snapshot.title.trim()
        ? snapshot.title.trim()
        : typeof snapshot.caption === "string" && snapshot.caption.trim()
        ? snapshot.caption.trim()
        : ""
    ).trim();

    const description = (
      typeof snapshot.description === "string" && snapshot.description.trim()
        ? snapshot.description.trim()
        : typeof extraOptions.description === "string" && extraOptions.description.trim()
        ? extraOptions.description.trim()
        : typeof snapshot.caption === "string" && snapshot.caption.trim()
        ? snapshot.caption.trim()
        : ""
    );

    // 4. Session Parsing & Cross-attempt Recovery
    let parsedSession: Record<string, any> | null = null;
    if (context.attempt.encryptedSessionData) {
      try {
        const raw = decryptToken(context.attempt.encryptedSessionData);
        parsedSession = JSON.parse(raw);
      } catch {
        // Corrupted session data will be discarded safely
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
      // The video ID is already known. Reconcile and verify processing status directly.
      await context.recordSession(existingVideoId, {
        uploadSessionId: parsedSession?.uploadSessionId || null,
        videoId: existingVideoId,
        processingStatus: parsedSession?.processingStatus || "processing",
        recoveredFromAttempt: true,
      });

      return await this.verifyAndComplete(existingVideoId, {
        pageId,
        accessToken,
        signal,
        context,
        uploadSessionId: parsedSession?.uploadSessionId,
      });
    }

    // 5. Resumable Upload Session Handling
    let uploadSessionId: string | null = null;
    let startOffset = 0;
    let endOffset = 0;

    if (
      parsedSession &&
      typeof parsedSession.uploadSessionId === "string" &&
      parsedSession.uploadSessionId.trim()
    ) {
      uploadSessionId = parsedSession.uploadSessionId.trim();
      startOffset = Number(parsedSession.startOffset) || 0;
      endOffset = Number(parsedSession.endOffset) || 0;
    }

    // If current attempt has no session, check previous attempts
    if (!uploadSessionId && context.attempt.attemptNumber > 1) {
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
          if (parsed && typeof parsed.uploadSessionId === "string" && parsed.uploadSessionId.trim()) {
            uploadSessionId = parsed.uploadSessionId.trim();
            startOffset = Number(parsed.startOffset) || 0;
            endOffset = Number(parsed.endOffset) || 0;
          }
        }
      } catch {
        // ignore
      }
    }

    // Check if recovery is resuming after Stage C dispatch marker
    if (context.attempt.dispatchOperation === "FACEBOOK_VIDEO_PUBLISH_FINISH") {
      // Finish was already dispatched. Check whether video was created or status query can resolve it.
      if (uploadSessionId) {
        try {
          const queryResult = await this.querySessionStatus(pageId, uploadSessionId, accessToken, signal);
          if (queryResult.videoId) {
            return await this.verifyAndComplete(queryResult.videoId, {
              pageId,
              accessToken,
              signal,
              context,
              uploadSessionId,
            });
          }
        } catch {
          // If query fails, fall through to ambiguous error
        }
      }

      throw new AmbiguousPublishError(
        "Publish operation timed out or crashed after Facebook finish dispatch marker was recorded. Post status cannot be definitively confirmed without manual administrative inspection.",
        context.attempt.attemptNumber
      );
    }

    // Phase A: Start Resumable Upload Session
    if (!uploadSessionId) {
      if (signal.aborted) {
        throw new WorkerExecutionError("Publish operation aborted before upload initialization.", false);
      }

      await context.recordDispatch("FACEBOOK_VIDEO_UPLOAD_INIT");

      const startResult = await this.initiateResumableUpload(
        pageId,
        videoSizeBytes,
        accessToken,
        signal
      );

      uploadSessionId = startResult.uploadSessionId;
      startOffset = startResult.startOffset;
      endOffset = startResult.endOffset;
      if (startResult.videoId) {
        existingVideoId = startResult.videoId;
      }

      await context.recordSession(existingVideoId || null, {
        uploadSessionId,
        videoId: existingVideoId || null,
        fileSizeBytes: videoSizeBytes,
        startOffset,
        endOffset,
        pageId,
      });
    }

    // Phase B: Transfer Video Chunks
    while (startOffset < videoSizeBytes && startOffset !== endOffset) {
      if (signal.aborted) {
        throw new WorkerExecutionError("Publish operation aborted during chunk transfer.", false);
      }

      const chunkEnd = Math.min(
        videoSizeBytes,
        endOffset > startOffset ? endOffset : startOffset + this.chunkSizeBytes
      );

      const chunkBuffer = await this.readVideoChunk(asset, startOffset, chunkEnd, signal);

      const transferResult = await this.transferChunkWithRetry(
        pageId,
        uploadSessionId,
        startOffset,
        chunkBuffer,
        accessToken,
        signal,
        context
      );

      startOffset = transferResult.startOffset;
      endOffset = transferResult.endOffset;

      await context.recordSession(existingVideoId || null, {
        uploadSessionId,
        videoId: existingVideoId || null,
        startOffset,
        endOffset,
      });

      // If server returned startOffset === endOffset, transfer is complete
      if (startOffset === endOffset && startOffset >= videoSizeBytes) {
        break;
      }
    }

    // Phase C: Finish Resumable Upload
    if (signal.aborted) {
      throw new WorkerExecutionError("Publish operation aborted before upload completion.", false);
    }

    await context.recordDispatch("FACEBOOK_VIDEO_PUBLISH_FINISH");

    let finishVideoId: string | null = null;
    try {
      const finishResult = await this.finishResumableUpload(
        pageId,
        uploadSessionId,
        title,
        description,
        accessToken,
        signal
      );
      finishVideoId = finishResult.videoId || existingVideoId;
    } catch (finishErr) {
      // If error occurs after finish dispatch marker, check whether Meta created the video
      if (signal.aborted) throw finishErr;

      // Try querying session status
      try {
        const queryRes = await this.querySessionStatus(pageId, uploadSessionId, accessToken, signal);
        if (queryRes.videoId) {
          finishVideoId = queryRes.videoId;
        }
      } catch {
        // Query failed
      }

      if (!finishVideoId) {
        throw new AmbiguousPublishError(
          `Publish finish request failed: ${finishErr instanceof Error ? finishErr.message : String(finishErr)}`,
          context.attempt.attemptNumber
        );
      }
    }

    if (!finishVideoId) {
      throw new FacebookPublishError("Facebook did not return a valid video ID upon upload completion.", false);
    }

    await context.recordSession(finishVideoId, {
      uploadSessionId,
      videoId: finishVideoId,
      finishSuccess: true,
    });

    // Phase D: Verification & Processing Poll
    return await this.verifyAndComplete(finishVideoId, {
      pageId,
      accessToken,
      signal,
      context,
      uploadSessionId,
    });
  }

  /* =====================================================================
   * Resumable Upload Sequence Implementation
   * ===================================================================== */

  /**
   * Phase A: Initiate upload session on /{pageId}/videos with upload_phase=start.
   */
  private async initiateResumableUpload(
    pageId: string,
    fileSizeBytes: number,
    accessToken: string,
    signal: AbortSignal
  ): Promise<{ uploadSessionId: string; videoId?: string; startOffset: number; endOffset: number }> {
    const url = `${this.graphBaseUrl}/${this.apiVersion}/${pageId}/videos`;

    const body = new URLSearchParams({
      upload_phase: "start",
      file_size: String(fileSizeBytes),
      access_token: accessToken,
    });

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal,
      });
    } catch (netErr: any) {
      if (signal.aborted) throw netErr;
      throw new FacebookPublishError(`Network error initiating Facebook video upload: ${netErr.message}`, true);
    }

    const data = await res.json().catch(() => ({}));

    if (!res.ok || data.error) {
      this.handleMetaApiError(data.error, res.status, "Initiating Facebook video upload");
    }

    const uploadSessionId = data.upload_session_id ? String(data.upload_session_id) : null;
    if (!uploadSessionId) {
      throw new FacebookPublishError("Facebook upload initialization response missing upload_session_id.", false);
    }

    const startOffset = Number(data.start_offset) || 0;
    const endOffset = Number(data.end_offset) || 0;
    const videoId = data.video_id ? String(data.video_id) : undefined;

    return { uploadSessionId, videoId, startOffset, endOffset };
  }

  /**
   * Phase B: Transfer a single chunk with retry and offset recovery.
   */
  private async transferChunkWithRetry(
    pageId: string,
    uploadSessionId: string,
    startOffset: number,
    chunkBuffer: Buffer | Uint8Array,
    accessToken: string,
    signal: AbortSignal,
    context: PublishContext
  ): Promise<{ startOffset: number; endOffset: number }> {
    let attempt = 0;
    while (attempt < this.maxStatusRetries) {
      attempt++;
      if (signal.aborted) {
        throw new WorkerExecutionError("Chunk transfer aborted.", false);
      }

      try {
        return await this.transferChunk(pageId, uploadSessionId, startOffset, chunkBuffer, accessToken, signal);
      } catch (err: any) {
        if (signal.aborted) throw err;
        if (err instanceof WorkerExecutionError && !err.isRetryable) {
          throw err;
        }

        // Check if session status can inform us of actual server-acknowledged offset
        try {
          const status = await this.querySessionStatus(pageId, uploadSessionId, accessToken, signal);
          if (status.startOffset !== undefined && status.endOffset !== undefined) {
            return { startOffset: status.startOffset, endOffset: status.endOffset };
          }
        } catch {
          // If query also fails, continue retry loop
        }

        if (attempt >= this.maxStatusRetries) {
          throw err;
        }
      }
    }

    throw new FacebookPublishError(
      `Failed to transfer chunk at offset ${startOffset} after ${this.maxStatusRetries} attempts.`,
      true
    );
  }

  /**
   * Sends a single chunk via multipart/form-data.
   */
  private async transferChunk(
    pageId: string,
    uploadSessionId: string,
    startOffset: number,
    chunkBuffer: Buffer | Uint8Array,
    accessToken: string,
    signal: AbortSignal
  ): Promise<{ startOffset: number; endOffset: number }> {
    const url = `${this.graphBaseUrl}/${this.apiVersion}/${pageId}/videos`;

    const formData = new FormData();
    formData.append("upload_phase", "transfer");
    formData.append("upload_session_id", uploadSessionId);
    formData.append("start_offset", String(startOffset));
    formData.append("access_token", accessToken);

    const blob = new Blob([chunkBuffer as any], { type: "video/mp4" });
    formData.append("video_file_chunk", blob, "video.mp4");

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: "POST",
        body: formData,
        signal,
      });
    } catch (netErr: any) {
      if (signal.aborted) throw netErr;
      throw new FacebookPublishError(`Network error transferring Facebook video chunk: ${netErr.message}`, true);
    }

    const data = await res.json().catch(() => ({}));

    if (!res.ok || data.error) {
      this.handleMetaApiError(data.error, res.status, `Transferring chunk at offset ${startOffset}`);
    }

    const newStartOffset = Number(data.start_offset);
    const newEndOffset = Number(data.end_offset);

    if (isNaN(newStartOffset) || isNaN(newEndOffset)) {
      throw new FacebookPublishError("Invalid offset response from Facebook chunk transfer.", true);
    }

    return { startOffset: newStartOffset, endOffset: newEndOffset };
  }

  /**
   * Phase C: Finish upload session.
   */
  private async finishResumableUpload(
    pageId: string,
    uploadSessionId: string,
    title: string,
    description: string,
    accessToken: string,
    signal: AbortSignal
  ): Promise<{ success: boolean; videoId?: string }> {
    const url = `${this.graphBaseUrl}/${this.apiVersion}/${pageId}/videos`;

    const body = new URLSearchParams({
      upload_phase: "finish",
      upload_session_id: uploadSessionId,
      access_token: accessToken,
    });

    if (title) body.set("title", title);
    if (description) body.set("description", description);

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal,
      });
    } catch (netErr: any) {
      if (signal.aborted) throw netErr;
      throw new FacebookPublishError(`Network error finishing Facebook video upload: ${netErr.message}`, true);
    }

    const data = await res.json().catch(() => ({}));

    if (!res.ok || data.error) {
      this.handleMetaApiError(data.error, res.status, "Finishing Facebook video upload");
    }

    const videoId = data.id ? String(data.id) : undefined;
    return { success: Boolean(data.success || data.id), videoId };
  }

  /**
   * Queries the status of an active resumable upload session.
   */
  private async querySessionStatus(
    pageId: string,
    uploadSessionId: string,
    accessToken: string,
    signal: AbortSignal
  ): Promise<{ startOffset?: number; endOffset?: number; videoId?: string }> {
    const url = `${this.graphBaseUrl}/${this.apiVersion}/${pageId}/videos`;

    const body = new URLSearchParams({
      upload_phase: "transfer",
      upload_session_id: uploadSessionId,
      access_token: accessToken,
    });

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal,
      });
    } catch (netErr: any) {
      if (signal.aborted) throw netErr;
      throw new FacebookPublishError(`Network error querying Facebook upload status: ${netErr.message}`, true);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      this.handleMetaApiError(data.error, res.status, "Querying Facebook upload session status");
    }

    const startOffset = data.start_offset !== undefined ? Number(data.start_offset) : undefined;
    const endOffset = data.end_offset !== undefined ? Number(data.end_offset) : undefined;
    const videoId = data.video_id ? String(data.video_id) : data.id ? String(data.id) : undefined;

    return { startOffset, endOffset, videoId };
  }

  /**
   * Supported video permalink lookup from Meta Graph API.
   * Dedicated lookup queries /{videoId}?fields=permalink_url.
   */
  private async fetchVideoPermalink(
    videoId: string,
    accessToken: string,
    signal: AbortSignal
  ): Promise<string | null> {
    const url = `${this.graphBaseUrl}/${this.apiVersion}/${videoId}?fields=permalink_url&access_token=${encodeURIComponent(
      accessToken
    )}`;

    try {
      const res = await this.fetchFn(url, { method: "GET", signal });
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      const normalized = normalizeFacebookPermalinkUrl(data.permalink_url);
      if (normalized) {
        return normalized;
      }
    } catch {
      // Network error during lookup
    }
    return null;
  }

  /**
   * Phase D: Post-upload verification and processing polling.
   */
  private async verifyAndComplete(
    videoId: string,
    params: {
      pageId: string;
      accessToken: string;
      signal: AbortSignal;
      context: PublishContext;
      uploadSessionId?: string | null;
    }
  ): Promise<PublishResult> {
    const { pageId, accessToken, signal, context, uploadSessionId } = params;

    const startTime = Date.now();

    while (Date.now() - startTime < this.maxProcessingWaitMs) {
      if (signal.aborted) {
        throw new WorkerExecutionError("Publish operation aborted during verification.", false);
      }

      const detailsUrl = `${this.graphBaseUrl}/${this.apiVersion}/${videoId}?fields=id,status,permalink_url,published&access_token=${encodeURIComponent(
        accessToken
      )}`;

      let res: Response;
      try {
        res = await this.fetchFn(detailsUrl, { method: "GET", signal });
      } catch (netErr: any) {
        if (signal.aborted) throw netErr;
        // Network blip while polling status: continue polling
        await this.delay(this.processingPollIntervalMs, signal);
        continue;
      }

      const data = await res.json().catch(() => ({}));

      if (!res.ok || data.error) {
        this.handleMetaApiError(data.error, res.status, `Verifying Facebook video ${videoId}`);
      }

      const videoStatus = data.status?.video_status;

      if (videoStatus === "ready" || (data.published && videoStatus !== "processing" && videoStatus !== "error")) {
        // Video processing complete!
        let canonicalUrl: string | null = normalizeFacebookPermalinkUrl(data.permalink_url);

        // If primary payload omitted permalink_url or returned an unverified URL, attempt dedicated lookup
        if (!canonicalUrl) {
          canonicalUrl = await this.fetchVideoPermalink(videoId, accessToken, signal);
        }

        if (canonicalUrl) {
          return {
            platformPostId: videoId,
            publishedUrl: canonicalUrl,
            metadata: this.sanitizeRawResponse(data),
          };
        }

        // Processing is complete but Meta has not yet generated/returned a verified, trusted permalink_url.
        // Safety invariants:
        // 1. Never fabricate or assume an unverified URL from page ID and video ID.
        // 2. Do not mark job PUBLISHED without a verified, trusted permalink.
        // 3. Preserve the videoId and session state so next attempt verifies directly without re-uploading.
        await context.recordSession(videoId, {
          uploadSessionId: uploadSessionId || null,
          videoId,
          processingStatus: "ready",
          permalinkPending: true,
        });

        throw new PublishRetryableError(
          `Facebook video ${videoId} is ready, but a valid, trusted permalink URL is not yet available from Meta Graph API. Preserving video ID and retrying verification.`,
          60
        );
      }

      if (videoStatus === "error") {
        const errorDetails = data.status?.processing_phase?.errors || data.status;
        throw new FacebookProcessingError(
          `Facebook reported processing error for video ${videoId}: ${JSON.stringify(errorDetails)}`,
          errorDetails
        );
      }

      // If video_status === "processing" or not yet ready, wait and poll again
      await this.delay(this.processingPollIntervalMs, signal);
    }

    // Video is uploaded and accepted by Facebook, but processing is still underway after timeout.
    // Preserve videoId in session so next attempt verifies directly without re-uploading.
    await context.recordSession(videoId, {
      uploadSessionId: uploadSessionId || null,
      videoId,
      processingStatus: "processing",
    });

    throw new PublishRetryableError(
      `Facebook video processing is currently underway for video ID: ${videoId}. Will retry verification on next attempt.`,
      60
    );
  }

  /* =====================================================================
   * Helpers
   * ===================================================================== */

  /**
   * Resolves the size of the video asset in bytes.
   */
  private async resolveVideoSize(asset: PreparedVideoAsset, signal: AbortSignal): Promise<number> {
    if (asset.contentLengthBytes && asset.contentLengthBytes > 0) {
      return asset.contentLengthBytes;
    }

    if (asset.localFilePath) {
      try {
        const stat = fs.statSync(asset.localFilePath);
        return stat.size;
      } catch {
        // fall back to remote probe
      }
    }

    if (asset.assetUrl) {
      try {
        // S3/Spaces presigned GetObject URLs are signed for GET, not HEAD.
        const rangeRes = await this.fetchFn(asset.assetUrl, {
          method: "GET",
          headers: { Range: "bytes=0-0" },
          signal,
        });
        if (rangeRes.status === 206) {
          const contentRange = rangeRes.headers.get("content-range");
          const match = contentRange?.match(/\/(\d+)$/);
          if (match) {
            const totalSize = parseInt(match[1], 10);
            if (totalSize > 0) return totalSize;
          }
        }
        if (rangeRes.ok) {
          const len = rangeRes.headers.get("content-length");
          if (len) {
            const parsed = parseInt(len, 10);
            if (parsed > 0) return parsed;
          }
        }

        const headRes = await this.fetchFn(asset.assetUrl, { method: "HEAD", signal });
        if (headRes.ok) {
          const len = headRes.headers.get("content-length");
          if (len) return parseInt(len, 10);
        }
      } catch {
        // ignore
      }
    }

    return 0;
  }

  /**
   * Reads a byte slice from the video asset.
   */
  private async readVideoChunk(
    asset: PreparedVideoAsset,
    start: number,
    end: number,
    signal?: AbortSignal
  ): Promise<Buffer | Uint8Array> {
    if (this.readFileChunkFn) {
      return await this.readFileChunkFn(asset.localFilePath || asset.assetUrl || "", start, end);
    }

    if (asset.localFilePath) {
      return await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        const stream = fs.createReadStream(asset.localFilePath!, {
          start,
          end: end - 1, // fs end is inclusive
        });

        stream.on("data", (chunk: string | Buffer) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
        });
        stream.on("end", () => resolve(Buffer.concat(chunks)));
        stream.on("error", (err) => reject(err));
      });
    }

    if (asset.assetUrl) {
      const res = await this.fetchFn(asset.assetUrl, {
        method: "GET",
        headers: {
          Range: `bytes=${start}-${end - 1}`,
        },
        signal,
      });

      if (!res.ok && res.status !== 206) {
        throw new FacebookPublishError(
          `Failed to fetch video chunk from remote storage: HTTP ${res.status}`,
          res.status >= 500 || res.status === 429
        );
      }

      const arrayBuffer = await res.arrayBuffer();
      return Buffer.from(arrayBuffer);
    }

    throw new FacebookVideoValidationError(
      "Video asset source missing (neither localFilePath nor assetUrl provided)."
    );
  }

  /**
   * Translates Meta Graph API error codes into classified REBX worker errors.
   */
  private handleMetaApiError(error: any, httpStatus: number, actionDescription: string): never {
    const errObj = error || {};
    const message = errObj.message || `Meta API error (${httpStatus})`;
    const code = Number(errObj.code);
    const subcode = Number(errObj.error_subcode);

    // Authentication & token invalidation (Code 190 or subcodes)
    if (code === 190 || [458, 460, 463, 467, 490].includes(subcode)) {
      throw new FacebookTokenError(
        `${actionDescription}: ${message} (code ${code}, subcode ${subcode})`,
        code,
        subcode
      );
    }

    // Permission errors
    if (
      code === 10 ||
      code === 200 ||
      code === 283 ||
      message.toLowerCase().includes("permission") ||
      message.toLowerCase().includes("pages_manage_posts")
    ) {
      throw new FacebookPermissionError(`${actionDescription}: ${message}`, code);
    }

    // Rate limits
    if (code === 4 || code === 17 || code === 32 || code === 613) {
      throw new FacebookRateLimitError(`${actionDescription}: ${message}`, code);
    }

    // Transient server errors (Meta code 1 or 2, or HTTP 5xx)
    if (code === 1 || code === 2 || httpStatus >= 500) {
      throw new FacebookPublishError(
        `${actionDescription}: ${message}`,
        true,
        errObj,
        code,
        subcode
      );
    }

    // General client/validation errors
    throw new FacebookPublishError(
      `${actionDescription}: ${message}`,
      false,
      errObj,
      code,
      subcode
    );
  }

  private sanitizeRawResponse(raw: unknown): Record<string, unknown> {
    if (!raw || typeof raw !== "object") return {};
    const sanitized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      if (
        key.toLowerCase().includes("token") ||
        key.toLowerCase().includes("secret") ||
        key.toLowerCase().includes("auth")
      ) {
        sanitized[key] = "[REDACTED]";
      } else {
        sanitized[key] = val;
      }
    }
    return sanitized;
  }

  private async delay(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => resolve(), ms);
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new WorkerExecutionError("Operation aborted during wait interval.", false));
          },
          { once: true }
        );
      }
    });
  }
}
