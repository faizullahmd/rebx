import "server-only";

import type { SocialMediaAccount } from "@prisma/client";
import { getMetaConfig } from "@/lib/security/meta-oauth";
import { refreshInstagramLongLivedToken } from "@/lib/security/meta-oauth";
import { prisma } from "@/lib/prisma";
import { encryptToken } from "@/lib/security/encryption";
import {
  AmbiguousPublishError,
  PublishRetryableError,
  WorkerExecutionError,
  type PublishPlatformAdapter,
  type PublishContext,
  type PublishResult,
} from "../types";

/* =====================================================================
 * Custom Classified Error Types
 * ===================================================================== */

export class InstagramPublishError extends WorkerExecutionError {
  public readonly platformErrorCode?: number;
  public readonly platformErrorSubcode?: number;

  constructor(
    message: string,
    isRetryable = false,
    details?: unknown,
    platformErrorCode?: number,
    platformErrorSubcode?: number
  ) {
    super(sanitizeLogMessage(message), isRetryable, sanitizeLogMessage(String(details ?? "")));
    this.name = "InstagramPublishError";
    this.platformErrorCode = platformErrorCode;
    this.platformErrorSubcode = platformErrorSubcode;
    Object.setPrototypeOf(this, InstagramPublishError.prototype);
  }
}

export class InstagramTokenError extends InstagramPublishError {
  constructor(message: string, platformErrorCode?: number, platformErrorSubcode?: number) {
    super(
      `Instagram authentication error: ${message}. Reauthorization is required.`,
      false,
      undefined,
      platformErrorCode,
      platformErrorSubcode
    );
    this.name = "InstagramTokenError";
    Object.setPrototypeOf(this, InstagramTokenError.prototype);
  }
}

export class InstagramPermissionError extends InstagramPublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(
      `Instagram permission error: ${message}. Please verify instagram_business_content_publishing scope.`,
      false,
      undefined,
      platformErrorCode
    );
    this.name = "InstagramPermissionError";
    Object.setPrototypeOf(this, InstagramPermissionError.prototype);
  }
}

export class InstagramRateLimitError extends InstagramPublishError {
  constructor(message: string, platformErrorCode?: number) {
    super(`Instagram API rate limit reached: ${message}`, true, undefined, platformErrorCode);
    this.name = "InstagramRateLimitError";
    Object.setPrototypeOf(this, InstagramRateLimitError.prototype);
  }
}

export class InstagramContainerError extends InstagramPublishError {
  constructor(message: string, isRetryable = false, platformErrorCode?: number) {
    super(`Instagram container processing error: ${message}`, isRetryable, undefined, platformErrorCode);
    this.name = "InstagramContainerError";
    Object.setPrototypeOf(this, InstagramContainerError.prototype);
  }
}

export class InstagramMediaValidationError extends InstagramPublishError {
  constructor(message: string) {
    super(`Instagram video media validation error: ${message}`, false);
    this.name = "InstagramMediaValidationError";
    Object.setPrototypeOf(this, InstagramMediaValidationError.prototype);
  }
}

/* =====================================================================
 * Helper to sanitize log messages & error messages
 * ===================================================================== */

function sanitizeLogMessage(input: string): string {
  if (!input) return "";
  return input
    .replace(/access_token=[^&]+/gi, "access_token=[REDACTED]")
    .replace(/bearer\s+[a-zA-Z0-9_\-\.]+/gi, "Bearer [REDACTED]")
    .replace(/X-Amz-Signature=[^&]+/gi, "X-Amz-Signature=[REDACTED]")
    .replace(/X-Amz-Credential=[^&]+/gi, "X-Amz-Credential=[REDACTED]");
}

/**
 * Safely parses scope tokens from comma-separated, space-separated, or JSON array formats.
 */
export function parseScopeTokens(rawScopes: unknown): string[] {
  if (!rawScopes) return [];
  if (Array.isArray(rawScopes)) {
    return rawScopes
      .flatMap((s) => (typeof s === "string" ? s.split(/[,\s]+/) : []))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof rawScopes === "string") {
    const trimmed = rawScopes.trim();
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed
            .flatMap((s) => (typeof s === "string" ? s.split(/[,\s]+/) : []))
            .map((s) => s.trim())
            .filter(Boolean);
        }
      } catch {
        // Fall back to split
      }
    }
    return trimmed
      .split(/[,\s]+/)
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }
  return [];
}

/* =====================================================================
 * Configuration Contract
 * ===================================================================== */

export interface InstagramAdapterConfig {
  apiVersion?: string;
  pollIntervalMs?: number;
  maxPollingDurationMs?: number;
  requestTimeoutMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * REBX Instagram Reels Publishing Adapter (Phase 3C Step 1)
 *
 * Implements the official Meta Graph API Reel publishing workflow:
 * Step A: Create Reel Container (`POST /{apiVersion}/{instagramAccountId}/media`)
 * Step B: Check Container Status (`GET /{apiVersion}/{containerId}?fields=status_code,status`)
 * Step C: Publish Reel (`POST /{apiVersion}/{instagramAccountId}/media_publish`)
 * Step D: Retrieve Published Media Details & Permalink (`GET /{apiVersion}/{mediaId}?fields=id,permalink`)
 */
export class InstagramPublishAdapter implements PublishPlatformAdapter {
  public readonly platform = "INSTAGRAM" as const;

  private readonly apiVersion: string;
  private readonly pollIntervalMs: number;
  private readonly maxPollingDurationMs: number;
  private readonly requestTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config?: InstagramAdapterConfig) {
    let defaultVersion = "v27.0";
    try {
      defaultVersion = getMetaConfig().graphApiVersion;
    } catch {
      // Use fallback when env is not set in tests
    }

    this.apiVersion = config?.apiVersion || process.env.META_GRAPH_API_VERSION || defaultVersion;
    this.pollIntervalMs = config?.pollIntervalMs ?? 60000; // Meta recommendation: ~1 minute intervals
    this.maxPollingDurationMs = config?.maxPollingDurationMs ?? 300000; // 5 minutes max processing window
    this.requestTimeoutMs = config?.requestTimeoutMs ?? 30000;
    this.fetchFn = config?.fetchFn || fetch;
  }

  /**
   * Pre-flight account validation before claiming/running.
   */
  public async validateAccount(account: SocialMediaAccount): Promise<void> {
    if (account.platform !== "INSTAGRAM") {
      throw new InstagramPublishError(
        `Invalid account platform: expected "INSTAGRAM", got "${account.platform}".`,
        false
      );
    }

    if (account.status !== "CONNECTED") {
      throw new InstagramPublishError(
        `Instagram account "${account.platformAccountName || account.id}" is not CONNECTED (status: ${account.status}).`,
        false
      );
    }

    if (!account.platformAccountId || !account.platformAccountId.trim()) {
      throw new InstagramPublishError(
        `Instagram account "${account.id}" is missing a valid platformAccountId.`,
        false
      );
    }

    // Permission scope check if scopes are present (exact scope token matching)
    if (account.scopes) {
      const scopeTokens = parseScopeTokens(account.scopes);
      const hasPublishScope =
        scopeTokens.includes("instagram_business_content_publish") ||
        scopeTokens.includes("instagram_business_content_publishing");
      if (!hasPublishScope) {
        throw new InstagramPermissionError(
          "Account missing required permission: instagram_business_content_publish"
        );
      }
    }
  }

  /**
   * Executes the full Instagram Reels publication pipeline.
   */
  public async publish(context: PublishContext): Promise<PublishResult> {
    const { job, account, asset, signal } = context;

    // 1. Ownership & Account Validation
    if (job.initiatedByAdminId !== account.connectedByAdminId) {
      throw new InstagramPublishError(
        `Unauthorized: Administrator ID ${job.initiatedByAdminId} does not own connected account "${account.id}".`,
        false
      );
    }

    await this.validateAccount(account);

    let accessToken = context.decryptedAccessToken;
    if (!accessToken || !accessToken.trim()) {
      throw new InstagramTokenError("Decrypted Instagram access token is empty.");
    }

    // Proactive token refresh if token has expired or is expiring within 5 minutes
    const isExpired =
      account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() <= Date.now();
    const isExpiringSoon =
      account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() - Date.now() < 300000;

    if (isExpired || isExpiringSoon) {
      try {
        const { refreshedToken, expiresInSeconds } =
          await refreshInstagramLongLivedToken(accessToken);
        accessToken = refreshedToken;

        await prisma.socialMediaAccount.update({
          where: { id: account.id },
          data: {
            encryptedAccessToken: encryptToken(refreshedToken),
            tokenExpiresAt: new Date(Date.now() + expiresInSeconds * 1000),
            status: "CONNECTED",
          },
        });
      } catch (refreshErr) {
        const msg = refreshErr instanceof Error ? refreshErr.message : String(refreshErr);
        // If token was already expired or refresh failed due to authorization loss, fail safely
        // without attempting publication with an invalid token.
        if (
          isExpired ||
          msg.toLowerCase().includes("reauthorization") ||
          msg.toLowerCase().includes("expired") ||
          msg.toLowerCase().includes("invalid")
        ) {
          throw new InstagramTokenError(msg);
        }
      }
    }

    const instagramAccountId = account.platformAccountId!.trim();

    // 2. Video Asset Validation
    if (asset.format !== "mp4") {
      throw new InstagramMediaValidationError(
        `Instagram Reels requires MP4 format. Found "${asset.format}".`
      );
    }

    if (asset.durationSec !== null && asset.durationSec !== undefined) {
      if (asset.durationSec < 3) {
        throw new InstagramMediaValidationError(
          `Video duration (${asset.durationSec}s) is too short for Instagram Reels (minimum 3 seconds).`
        );
      }
      if (asset.durationSec > 900) {
        throw new InstagramMediaValidationError(
          `Video duration (${asset.durationSec}s) exceeds Instagram Reels limit (maximum 15 minutes / 900 seconds).`
        );
      }
    }

    const videoUrl = asset.assetUrl;
    if (!videoUrl || !videoUrl.startsWith("http")) {
      throw new InstagramMediaValidationError(
        "Invalid video asset: public video_url is required for Instagram Reel upload."
      );
    }

    // 3. Assemble Caption & Settings
    const snapshot = (job.contentSnapshot && typeof job.contentSnapshot === "object"
      ? job.contentSnapshot
      : {}) as Record<string, unknown>;

    const baseCaption =
      typeof snapshot.caption === "string" && snapshot.caption.trim()
        ? snapshot.caption.trim()
        : typeof snapshot.title === "string"
        ? snapshot.title.trim()
        : "";

    const tags = Array.isArray(snapshot.tags) ? snapshot.tags : [];
    const tagString = tags
      .filter((t) => typeof t === "string" && t.trim())
      .map((t) => (t.startsWith("#") ? t : `#${t}`))
      .join(" ");

    const fullCaption =
      tagString && !baseCaption.includes(tagString)
        ? `${baseCaption}\n\n${tagString}`.trim()
        : baseCaption;

    const extra = (snapshot.extraOptions && typeof snapshot.extraOptions === "object"
      ? snapshot.extraOptions
      : {}) as Record<string, unknown>;

    const shareToFeed = extra.shareToFeed !== false;

    // 4. Step A: Create Reel Container
    await context.updateProgress(35, "CREATING_REELS_CONTAINER");
    if (signal.aborted) throw new Error("Job aborted before container creation");

    const containerId = await this.createReelsContainer({
      instagramAccountId,
      accessToken,
      videoUrl,
      caption: fullCaption,
      shareToFeed,
      signal,
    });

    // Record session immediately with containerId
    await context.recordSession(containerId, {
      containerId,
      status: "IN_PROGRESS",
      instagramAccountId,
      createdAt: new Date().toISOString(),
    });

    // 5. Step B: Poll Container Status until FINISHED
    await context.updateProgress(50, "PROCESSING_REELS_CONTAINER");
    await this.pollContainerStatus(containerId, accessToken, signal, context.updateProgress);

    // 6. Step C: Publish the Reel
    await context.updateProgress(75, "PUBLISHING_REEL");
    if (signal.aborted) throw new Error("Job aborted before media publish");

    // CRITICAL: Record Stage A External Dispatch Marker before dispatching media_publish
    await context.recordDispatch("INSTAGRAM_MEDIA_PUBLISH");

    const mediaId = await this.publishReel(instagramAccountId, containerId, accessToken, signal);

    // 7. Step D: Retrieve Published Media Details (Verified Permalink)
    await context.updateProgress(90, "FETCHING_PERMALINK");
    const permalink = await this.fetchPublishedPermalink(mediaId, accessToken, signal, containerId);

    await context.updateProgress(100, "PUBLISHED");

    return {
      platformPostId: mediaId,
      publishedUrl: permalink,
      metadata: {
        instagramAccountId,
        containerId,
        mediaId,
        permalink,
        publishedAt: new Date().toISOString(),
      },
    };
  }

  /**
   * Step A: Calls POST /{apiVersion}/{instagramAccountId}/media to create a Reel container.
   */
  private async createReelsContainer(params: {
    instagramAccountId: string;
    accessToken: string;
    videoUrl: string;
    caption: string;
    shareToFeed: boolean;
    signal: AbortSignal;
  }): Promise<string> {
    const url = `https://graph.instagram.com/${this.apiVersion}/${params.instagramAccountId}/media`;

    const bodyParams = new URLSearchParams();
    bodyParams.set("media_type", "REELS");
    bodyParams.set("video_url", params.videoUrl);
    bodyParams.set("caption", params.caption);
    bodyParams.set("share_to_feed", params.shareToFeed ? "true" : "false");
    bodyParams.set("access_token", params.accessToken);

    let res: Response;
    try {
      res = await this.fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: bodyParams.toString(),
        signal: params.signal,
      });
    } catch (err) {
      if (params.signal.aborted) throw err;
      throw new PublishRetryableError(
        `Network error during Instagram Reel container creation: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    let data: any;
    try {
      data = await res.json();
    } catch {
      throw new PublishRetryableError(
        `Failed to parse Instagram API response on container creation (HTTP ${res.status}).`
      );
    }

    if (!res.ok || data.error) {
      this.classifyPlatformError(data.error || { message: `HTTP ${res.status}` }, "container_creation");
    }

    if (!data.id || typeof data.id !== "string" || !data.id.trim()) {
      throw new InstagramPublishError(
        "Invalid container creation response: missing or invalid container ID.",
        false,
        data
      );
    }

    return data.id.trim();
  }

  /**
   * Step B: Polls GET /{apiVersion}/{containerId}?fields=status_code,status until FINISHED.
   */
  private async pollContainerStatus(
    containerId: string,
    accessToken: string,
    signal: AbortSignal,
    updateProgress?: (progress: number, stage?: string) => Promise<void>
  ): Promise<void> {
    const startTime = Date.now();
    const url = new URL(`https://graph.instagram.com/${this.apiVersion}/${containerId}`);
    url.searchParams.set("fields", "status_code,status");
    url.searchParams.set("access_token", accessToken);

    while (Date.now() - startTime < this.maxPollingDurationMs) {
      if (signal.aborted) {
        throw new Error("Job aborted during container status polling");
      }

      let res: Response;
      try {
        res = await this.fetchWithTimeout(url.toString(), {
          method: "GET",
          signal,
        });
      } catch (err) {
        if (signal.aborted) throw err;
        // Transient poll error: wait and retry
        await this.sleep(this.pollIntervalMs, signal);
        continue;
      }

      let data: any;
      try {
        data = await res.json();
      } catch {
        await this.sleep(this.pollIntervalMs, signal);
        continue;
      }

      if (!res.ok || data.error) {
        this.classifyPlatformError(data.error || { message: `HTTP ${res.status}` }, "container_polling");
      }

      const statusCode = (data.status_code || "").toUpperCase();

      if (statusCode === "FINISHED") {
        return; // Success! Ready to publish
      }

      // Container has already been published: calling media_publish again would create duplicate
      // or undefined behavior. Move to ambiguous outcome for safe manual reconciliation.
      if (statusCode === "PUBLISHED") {
        throw new AmbiguousPublishError(
          `Instagram container "${containerId}" is already marked PUBLISHED on Instagram. Calling media_publish again is prevented. Requires manual reconciliation to verify post ID and permalink.`,
          { containerId, statusCode: "PUBLISHED" }
        );
      }

      if (statusCode === "ERROR") {
        throw new InstagramContainerError(
          data.status || "Instagram media container processing failed with ERROR status.",
          false
        );
      }

      if (statusCode === "EXPIRED") {
        throw new InstagramContainerError(
          "Instagram media container expired before publishing.",
          false
        );
      }

      if (statusCode === "IN_PROGRESS" || statusCode === "") {
        // Container still processing: wait and poll again
        const elapsed = Date.now() - startTime;
        const progressPct = 50 + Math.min(20, Math.floor((elapsed / this.maxPollingDurationMs) * 20));
        await updateProgress?.(progressPct, "PROCESSING_REELS_CONTAINER");

        await this.sleep(this.pollIntervalMs, signal);
        continue;
      }

      // Unexpected platform status code
      throw new InstagramContainerError(
        `Unexpected container status_code received from Instagram: "${statusCode}".`,
        false
      );
    }

    // Polling timeout
    throw new InstagramContainerError(
      `Instagram media container processing timed out after ${Math.round(this.maxPollingDurationMs / 1000)} seconds.`,
      false
    );
  }

  /**
   * Step C: Calls POST /{apiVersion}/{instagramAccountId}/media_publish to publish the Reel.
   */
  private async publishReel(
    instagramAccountId: string,
    containerId: string,
    accessToken: string,
    signal: AbortSignal
  ): Promise<string> {
    const url = `https://graph.instagram.com/${this.apiVersion}/${instagramAccountId}/media_publish`;

    const bodyParams = new URLSearchParams();
    bodyParams.set("creation_id", containerId);
    bodyParams.set("access_token", accessToken);

    let res: Response;
    try {
      res = await this.fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: bodyParams.toString(),
        signal,
      });
    } catch (err) {
      // Network timeout or connection drop AFTER dispatch intent was recorded:
      // We cannot assume whether Meta successfully published the Reel or not!
      throw new AmbiguousPublishError(
        `Network timeout/abort occurred during Instagram media_publish for container "${containerId}": ${
          err instanceof Error ? err.message : String(err)
        }`,
        { containerId, error: err instanceof Error ? err.message : String(err) }
      );
    }

    let data: any;
    try {
      data = await res.json();
    } catch {
      throw new AmbiguousPublishError(
        `Failed to parse response body from Instagram media_publish for container "${containerId}" (HTTP ${res.status}).`,
        { containerId, status: res.status }
      );
    }

    if (!res.ok || data.error) {
      this.classifyPlatformError(data.error || { message: `HTTP ${res.status}` }, "media_publish");
    }

    if (!data.id || typeof data.id !== "string" || !data.id.trim()) {
      throw new InstagramPublishError(
        "Invalid publish response: Instagram returned success without a valid media ID.",
        false,
        data
      );
    }

    return data.id.trim();
  }

  /**
   * Step D: Calls GET /{apiVersion}/{mediaId}?fields=id,permalink to retrieve official permalink.
   */
  private async fetchPublishedPermalink(
    mediaId: string,
    accessToken: string,
    signal: AbortSignal,
    containerId: string
  ): Promise<string> {
    const url = new URL(`https://graph.instagram.com/${this.apiVersion}/${mediaId}`);
    url.searchParams.set("fields", "id,permalink");
    url.searchParams.set("access_token", accessToken);

    let res: Response;
    try {
      res = await this.fetchWithTimeout(url.toString(), {
        method: "GET",
        signal,
      });
    } catch (err) {
      // Publication happened on Instagram, but permalink retrieval failed:
      // Ambiguous resolution required to prevent duplicate publication.
      throw new AmbiguousPublishError(
        `Instagram Reel published with ID "${mediaId}", but permalink request failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
        { mediaId, containerId, error: err instanceof Error ? err.message : String(err) }
      );
    }

    let data: any;
    try {
      data = await res.json();
    } catch {
      throw new AmbiguousPublishError(
        `Instagram Reel published with ID "${mediaId}", but permalink response could not be parsed.`,
        { mediaId, containerId }
      );
    }

    if (!res.ok || data.error) {
      throw new AmbiguousPublishError(
        `Instagram Reel published with ID "${mediaId}", but permalink lookup returned error: ${
          data.error?.message || "Unknown error"
        }`,
        { mediaId, containerId, error: data.error }
      );
    }

    const permalink = data.permalink;
    if (!permalink || typeof permalink !== "string" || !permalink.trim()) {
      throw new AmbiguousPublishError(
        `Instagram Reel published with ID "${mediaId}", but no permalink field was returned by Meta.`,
        { mediaId, containerId, data }
      );
    }

    return permalink.trim();
  }

  /**
   * Error classification according to Meta Graph API error codes.
   */
  private classifyPlatformError(error: any, phase: string): never {
    const code = Number(error.code);
    const subcode = Number(error.error_subcode);
    const message = error.message || error.error_user_msg || "Unknown Meta Graph API error";

    // 1. Invalid / Expired Token
    // Code 190 (Invalid OAuth access token), Subcodes 463 (expired), 467 (invalid access token)
    if (code === 190 || subcode === 463 || subcode === 467 || message.toLowerCase().includes("session has expired")) {
      throw new InstagramTokenError(message, code, subcode);
    }

    // 2. Permission Errors
    // Code 10 (Permission Denied), Code 200 (Permissions error), Code 100 with permission notice
    if (code === 10 || code === 200 || message.toLowerCase().includes("permission")) {
      throw new InstagramPermissionError(message, code);
    }

    // 3. Rate Limit Errors
    // Code 4 (Too many calls), Code 17 (User request limit reached), Code 32 (Page request limit), Code 613 (Calls to this api have exceeded rate limit)
    if (code === 4 || code === 17 || code === 32 || code === 613 || message.toLowerCase().includes("rate limit")) {
      throw new InstagramRateLimitError(message, code);
    }

    // 4. Server Errors (5xx)
    if (code === 1 || code === 2 || (code >= 500 && code < 600)) {
      throw new PublishRetryableError(`Meta temporary server error (${code}): ${message}`);
    }

    // 5. Media & General publishing error
    throw new InstagramPublishError(
      `Instagram API error during ${phase} (${code || "unknown"}): ${message}`,
      false,
      error,
      code,
      subcode
    );
  }

  /**
   * Fetch with timeout wrapper respecting AbortSignal.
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
   * Sleep helper respecting AbortSignal.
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
