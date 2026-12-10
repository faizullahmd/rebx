import "server-only";

import type {
  SocialPublishJob,
  SocialPublishAttempt,
  SocialPlatform,
  SocialMediaAccount,
} from "@prisma/client";

export type {
  SocialPublishJob,
  SocialPublishAttempt,
  SocialPlatform,
  SocialMediaAccount,
};

/* =====================================================================
 * Worker Configuration & Logger
 * ===================================================================== */

export interface PublishingWorkerConfig {
  /** Unique identifier for this worker instance (e.g. "rebx-publish-worker-1") */
  workerId: string;
  /** Polling interval when active jobs exist (milliseconds) */
  pollIntervalMs: number;
  /** Backoff delay when the pending queue is empty (milliseconds) */
  emptyQueueBackoffMs: number;
  /** Lease duration in seconds claimed by worker (e.g. 300 = 5 minutes) */
  leaseDurationSeconds: number;
  /** Heartbeat ping interval (milliseconds, e.g. 15000 = 15s) */
  heartbeatIntervalMs: number;
  /** Lease extension interval (milliseconds, e.g. 60000 = 1m) */
  leaseRenewalIntervalMs: number;
  /** Maximum concurrent publishing jobs handled by this worker (default 1) */
  maxConcurrentJobs: number;
  /** Grace period for in-flight jobs on SIGINT/SIGTERM shutdown (milliseconds) */
  shutdownGracePeriodMs: number;
  /** Expiration duration for signed Spaces URLs (seconds, e.g. 900 = 15m) */
  signedUrlExpiresInSeconds: number;
  /** Stale job recovery check interval (milliseconds, e.g. 60000 = 1m) */
  recoveryIntervalMs: number;
  /** Whether the background stale job recovery loop is enabled */
  recoveryEnabled: boolean;
  /** Optional stale threshold override (milliseconds) */
  staleThresholdMs?: number;
}

export interface WorkerLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  debug(message: string, meta?: Record<string, unknown>): void;
}

/* =====================================================================
 * Asset Preparation Types
 * ===================================================================== */

export interface PreparedVideoAsset {
  /** Storage backend provider */
  provider: "spaces" | "local";
  /** Presigned URL (for Spaces) or HTTP streamable preview URL */
  assetUrl?: string;
  /** Absolute local filesystem path (for local dev / testing) */
  localFilePath?: string;
  /** Video duration in seconds */
  durationSec: number | null;
  /** Aspect ratio string (e.g. "9:16", "16:9") */
  aspectRatio: string | null;
  /** Video container format */
  format: "mp4";
  /** Size in bytes if known */
  contentLengthBytes?: number;
}

/* =====================================================================
 * Platform Adapter & Execution Context (Phase 3B / Phase 3C boundary)
 * ===================================================================== */

export interface PublishContext {
  /** The claimed publish job */
  job: SocialPublishJob;
  /** The current execution attempt */
  attempt: SocialPublishAttempt;
  /** The connected social account */
  account: SocialMediaAccount;
  /** Decrypted platform access token */
  decryptedAccessToken: string;
  /** Prepared video asset (never contains raw storage secrets) */
  asset: PreparedVideoAsset;
  /** Abort signal that fires if lease is lost or worker shuts down */
  signal: AbortSignal;
  /** Reports progress (0-100) and current pipeline stage */
  updateProgress: (progress: number, stage?: string) => Promise<void>;
  /** Stage A: Records external network dispatch intent prior to calling platform API */
  recordDispatch: (operation: string) => Promise<void>;
  /** Stage B: Records platform session identifier (e.g. upload container or session ID) */
  recordSession: (
    platformExternalId?: string | null,
    sessionData?: Record<string, unknown> | string | null
  ) => Promise<void>;
}

export interface PublishResult {
  /** Verified platform post or reel ID returned by platform */
  platformPostId: string;
  /** Publicly accessible canonical URL for the published post */
  publishedUrl: string;
  /** Additional platform metadata to record */
  metadata?: Record<string, unknown>;
}

export interface PublishPlatformAdapter {
  /** Supported platform */
  readonly platform: SocialPlatform;
  /** Optional pre-flight account validation */
  validateAccount?(account: SocialMediaAccount): Promise<void>;
  /** Publishes video asset to the target platform */
  publish(context: PublishContext): Promise<PublishResult>;
}

/* =====================================================================
 * Worker Error Classes
 * ===================================================================== */

export class WorkerExecutionError extends Error {
  public readonly isRetryable: boolean;
  public readonly details?: unknown;

  constructor(message: string, isRetryable = false, details?: unknown) {
    super(message);
    this.name = "WorkerExecutionError";
    this.isRetryable = isRetryable;
    this.details = details;
    Object.setPrototypeOf(this, WorkerExecutionError.prototype);
  }
}

export class AdapterNotRegisteredError extends Error {
  public readonly platform: SocialPlatform;

  constructor(platform: SocialPlatform, customMessage?: string) {
    super(
      customMessage ||
        `No publishing adapter registered for platform "${platform}". Phase 3C implementation required.`
    );
    this.name = "AdapterNotRegisteredError";
    this.platform = platform;
    Object.setPrototypeOf(this, AdapterNotRegisteredError.prototype);
  }
}

export class AssetPreparationError extends Error {
  public readonly renderJobId?: string | null;
  public readonly causeDetails?: unknown;

  constructor(message: string, renderJobId?: string | null, causeDetails?: unknown) {
    super(message);
    this.name = "AssetPreparationError";
    this.renderJobId = renderJobId;
    this.causeDetails = causeDetails;
    Object.setPrototypeOf(this, AssetPreparationError.prototype);
  }
}

export class AmbiguousPublishError extends Error {
  public readonly reason: string;
  public readonly details?: unknown;

  constructor(reason: string, details?: unknown) {
    super(reason);
    this.name = "AmbiguousPublishError";
    this.reason = reason;
    this.details = details;
    Object.setPrototypeOf(this, AmbiguousPublishError.prototype);
  }
}

export class PublishRetryableError extends Error {
  public readonly details?: unknown;

  constructor(message: string, details?: unknown) {
    super(message);
    this.name = "PublishRetryableError";
    this.details = details;
    Object.setPrototypeOf(this, PublishRetryableError.prototype);
  }
}
