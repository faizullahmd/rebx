import "server-only";

import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { encryptToken, decryptToken } from "@/lib/security/encryption";
import type {
  SocialPublishJob,
  SocialPublishAttempt,
  SocialPublishResolution,
} from "@prisma/client";

// Re-export Prisma enums and types for consumers
export {
  SocialPublishJobStatus,
  SocialPublishAttemptStatus,
  PublishResolutionType,
  PublishVerificationType,
  SocialPlatform,
} from "@prisma/client";

import type {
  SocialPublishJobStatus,
  SocialPublishAttemptStatus,
  PublishResolutionType,
  PublishVerificationType,
  SocialPlatform,
} from "@prisma/client";

/* =====================================================================
 * Custom Error Definitions
 * ===================================================================== */

export class OptimisticLeaseLostError extends Error {
  public readonly jobId?: string;
  public readonly workerId?: string;
  public readonly expectedVersion?: number;
  public readonly actualVersion?: number;

  constructor(
    message: string,
    details?: {
      jobId?: string;
      workerId?: string;
      expectedVersion?: number;
      actualVersion?: number;
    }
  ) {
    super(message);
    this.name = "OptimisticLeaseLostError";
    this.jobId = details?.jobId;
    this.workerId = details?.workerId;
    this.expectedVersion = details?.expectedVersion;
    this.actualVersion = details?.actualVersion;
    Object.setPrototypeOf(this, OptimisticLeaseLostError.prototype);
  }
}

export class PublishConcurrencyConflictError extends Error {
  public readonly conflictType: "ACTIVE_LOCK_KEY" | "REQUEST_ID_CONFLICT";
  public readonly existingJobId?: string;
  public readonly activeLockKey?: string;
  public readonly publishRequestId?: string;

  constructor(
    message: string,
    details: {
      conflictType: "ACTIVE_LOCK_KEY" | "REQUEST_ID_CONFLICT";
      existingJobId?: string;
      activeLockKey?: string;
      publishRequestId?: string;
    }
  ) {
    super(message);
    this.name = "PublishConcurrencyConflictError";
    this.conflictType = details.conflictType;
    this.existingJobId = details.existingJobId;
    this.activeLockKey = details.activeLockKey;
    this.publishRequestId = details.publishRequestId;
    Object.setPrototypeOf(this, PublishConcurrencyConflictError.prototype);
  }
}

export class JobValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobValidationError";
    Object.setPrototypeOf(this, JobValidationError.prototype);
  }
}

/* =====================================================================
 * DTOs and Parameter Types
 * ===================================================================== */

export interface CanonicalContentInput {
  adminId: number;
  projectId: string;
  renderJobId: string;
  socialAccountId: string;
  platform: SocialPlatform;
  title: string;
  caption?: string | null;
  tags?: string[] | null;
  videoUrl: string;
  extraOptions?: Record<string, unknown> | null;
}

export interface CreateSocialPublishJobParams {
  publishRequestId?: string;
  adminId: number;
  projectId: string;
  renderJobId: string;
  socialAccountId: string;
  title: string;
  caption?: string | null;
  tags?: string[] | null;
  videoUrl?: string | null;
  extraOptions?: Record<string, unknown> | null;
  maxRetries?: number;
}

export interface TransitionJobToPublishedParams {
  jobId: string;
  workerId?: string;
  expectedLeaseVersion?: number;
  expectedAttemptNumber?: number;
  verificationType: PublishVerificationType;
  platformPostId: string;
  publishedUrl: string;
  adminId?: number;
  resolutionNotes?: string;
}

export interface RecordDispatchParams {
  jobId: string;
  attemptNumber: number;
  workerId: string;
  dispatchOperation: string;
  dispatchedAt?: Date;
}

export interface RecordSessionParams {
  jobId: string;
  attemptNumber: number;
  workerId: string;
  platformExternalId?: string | null;
  sessionData?: Record<string, unknown> | string | null;
}

export interface FailPublishAttemptParams {
  jobId: string;
  attemptNumber: number;
  workerId: string;
  errorMessage: string;
  errorDetails?: unknown;
  isRetryable?: boolean;
}

export interface AbortAmbiguousParams {
  jobId: string;
  attemptNumber: number;
  workerId: string;
  reason: string;
  errorDetails?: unknown;
}

export interface ResolveAsPublishedParams {
  jobId: string;
  adminId: number;
  suppliedPostUrlOrId: string;
  resolutionNotes: string;
  platformPostId?: string;
  publishedUrl?: string;
}

export interface ConfirmNotPublishedAndRetryParams {
  jobId: string;
  adminId: number;
  resolutionNotes: string;
}

export interface CancelPublishJobParams {
  jobId: string;
  adminId?: number;
  reason?: string;
}

export interface ListSocialPublishJobsParams {
  adminId?: number;
  projectId?: string;
  renderJobId?: string;
  platform?: SocialPlatform;
  status?: SocialPublishJobStatus | SocialPublishJobStatus[];
  includeDeleted?: boolean;
  skip?: number;
  take?: number;
}

export type SocialPublishJobWithAttempts = SocialPublishJob & {
  attempts: SocialPublishAttempt[];
  resolutions?: SocialPublishResolution[];
};

/* =====================================================================
 * Canonical Hash and 5-Point Validation
 * ===================================================================== */

/**
 * Computes a deterministic SHA-256 canonical content hash over publishing parameters.
 * Keys and tag arrays are canonically sorted to ensure repeatable idempotency evaluation.
 */
export function computePublishContentHash(input: CanonicalContentInput): string {
  const sortedTags = Array.isArray(input.tags) ? [...input.tags].sort() : [];
  const normalizedExtra =
    input.extraOptions && typeof input.extraOptions === "object"
      ? input.extraOptions
      : {};

  const canonicalPayload = {
    adminId: input.adminId,
    caption: input.caption || "",
    extraOptions: normalizedExtra,
    platform: input.platform,
    projectId: input.projectId,
    renderJobId: input.renderJobId,
    socialAccountId: input.socialAccountId,
    tags: sortedTags,
    title: input.title,
    videoUrl: input.videoUrl,
  };

  const serialized = JSON.stringify(canonicalPayload, Object.keys(canonicalPayload).sort());
  return crypto.createHash("sha256").update(serialized, "utf8").digest("hex");
}

/**
 * Validates an incoming publishRequestId against existing records using 5-point verification.
 */
export async function validatePublishRequestId(
  publishRequestId: string,
  expected: {
    adminId: number;
    projectId: string;
    renderJobId: string;
    socialAccountId: string;
    contentHash: string;
  }
): Promise<{ matches: boolean; existingJob: SocialPublishJob | null }> {
  const existingJob = await prisma.socialPublishJob.findUnique({
    where: { publishRequestId },
  });

  if (!existingJob) {
    return { matches: false, existingJob: null };
  }

  const matches =
    existingJob.initiatedByAdminId === expected.adminId &&
    existingJob.projectId === expected.projectId &&
    existingJob.renderJobId === expected.renderJobId &&
    existingJob.socialAccountId === expected.socialAccountId &&
    existingJob.contentHash === expected.contentHash;

  return { matches, existingJob };
}

/* =====================================================================
 * Core Job Creation with Active Lock Key & Deferral Rules
 * ===================================================================== */

/**
 * Creates a new SocialPublishJob with 5-point idempotency and activeLockKey mutual exclusion.
 * Explicitly rejects X (Twitter) automatic publishing with the deferred notice.
 */
export async function createSocialPublishJob(
  params: CreateSocialPublishJobParams
): Promise<SocialPublishJob> {
  const {
    adminId,
    projectId,
    renderJobId,
    socialAccountId,
    title,
    caption,
    tags,
    extraOptions,
    maxRetries = 3,
  } = params;

  // 1. Fetch and validate social account
  const account = await prisma.socialMediaAccount.findUnique({
    where: { id: socialAccountId },
  });
  if (!account) {
    throw new JobValidationError(`Social media account with ID "${socialAccountId}" not found.`);
  }

  // 2. Enforce platform deferral rule for X (Twitter)
  if (account.platform === "X" || (params as unknown as Record<string, unknown>).platform === "X") {
    throw new JobValidationError(
      "Automatic publishing to X (Twitter) is currently deferred. Please use the manual sharing card below."
    );
  }

  // Validate account connection status
  if (account.status !== "CONNECTED") {
    throw new JobValidationError(
      `Social account "${account.platformAccountName || account.id}" is not connected (status: ${account.status}).`
    );
  }
  if (account.connectedByAdminId !== adminId) {
    throw new JobValidationError("Unauthorized: Admin does not own this connected social account.");
  }

  // 3. Fetch and validate project
  const project = await prisma.videoProject.findUnique({
    where: { id: projectId },
  });
  if (!project) {
    throw new JobValidationError(`Video project with ID "${projectId}" not found.`);
  }

  // 4. Fetch and validate render job
  const renderJob = await prisma.videoRenderJob.findUnique({
    where: { id: renderJobId },
  });
  if (!renderJob) {
    throw new JobValidationError(`Render job with ID "${renderJobId}" not found.`);
  }
  if (renderJob.status !== "COMPLETED") {
    throw new JobValidationError(
      `Render job is not completed (current status: ${renderJob.status}). Cannot publish incomplete render.`
    );
  }

  const finalVideoUrl =
    params.videoUrl ||
    renderJob.outputStorageKey ||
    ((renderJob as unknown as Record<string, unknown>).videoUrl as string | undefined);
  if (!finalVideoUrl) {
    throw new JobValidationError("Render job does not have a valid videoUrl output.");
  }

  // 5. Fetch admin user info
  const admin = await prisma.user.findUnique({
    where: { id: adminId },
  });
  if (!admin) {
    throw new JobValidationError(`Admin user with ID "${adminId}" not found.`);
  }

  // 6. Compute canonical content hash
  const contentHash = computePublishContentHash({
    adminId,
    projectId,
    renderJobId,
    socialAccountId,
    platform: account.platform,
    title,
    caption,
    tags,
    videoUrl: finalVideoUrl,
    extraOptions,
  });

  const publishRequestId = params.publishRequestId || crypto.randomUUID();

  // 7. Check 5-point idempotency for publishRequestId
  const existingJob = await prisma.socialPublishJob.findUnique({
    where: { publishRequestId },
  });

  if (existingJob) {
    const isExactMatch =
      existingJob.initiatedByAdminId === adminId &&
      existingJob.projectId === projectId &&
      existingJob.renderJobId === renderJobId &&
      existingJob.socialAccountId === socialAccountId &&
      existingJob.contentHash === contentHash;

    if (isExactMatch) {
      return existingJob; // Idempotent 200 replay
    }

    throw new PublishConcurrencyConflictError(
      `publishRequestId "${publishRequestId}" already exists with conflicting parameters.`,
      {
        conflictType: "REQUEST_ID_CONFLICT",
        existingJobId: existingJob.id,
        publishRequestId,
      }
    );
  }

  // 8. Construct activeLockKey and check for active concurrent jobs
  const activeLockKey = `${renderJobId}_${socialAccountId}`;

  const existingActive = await prisma.socialPublishJob.findUnique({
    where: { activeLockKey },
  });
  if (existingActive) {
    throw new PublishConcurrencyConflictError(
      `An active publish job already exists for this render job and social account (Job ID: ${existingActive.id}, Status: ${existingActive.status}).`,
      {
        conflictType: "ACTIVE_LOCK_KEY",
        existingJobId: existingActive.id,
        activeLockKey,
      }
    );
  }

  // 9. Assemble historical snapshot
  const historicalPlatform = account.platform;
  const historicalAccountName = account.platformAccountName || account.platformAccountId || "Unknown";
  const historicalAccountHandle = account.platformAccountHandle || null;
  const historicalAdminName = admin.name || null;
  const historicalAdminEmail = admin.email || null;
  const historicalProjectTitle = project.title || "Untitled Project";
  const outputMeta = (renderJob.outputMetadata && typeof renderJob.outputMetadata === "object"
    ? renderJob.outputMetadata
    : {}) as Record<string, unknown>;
  const snapshotObj = (renderJob.snapshot && typeof renderJob.snapshot === "object"
    ? renderJob.snapshot
    : {}) as Record<string, unknown>;
  const videoSettings = (snapshotObj.videoSettings && typeof snapshotObj.videoSettings === "object"
    ? snapshotObj.videoSettings
    : {}) as Record<string, unknown>;

  const historicalVideoDuration: number | null =
    typeof outputMeta.totalDurationSec === "number"
      ? (outputMeta.totalDurationSec as number)
      : typeof videoSettings.totalCalculatedDuration === "number"
      ? (videoSettings.totalCalculatedDuration as number)
      : typeof (renderJob as unknown as Record<string, unknown>).duration === "number"
      ? ((renderJob as unknown as Record<string, unknown>).duration as number)
      : null;

  const historicalVideoAspectRatio: string | null =
    typeof outputMeta.aspectRatio === "string"
      ? (outputMeta.aspectRatio as string)
      : typeof videoSettings.aspectRatio === "string"
      ? (videoSettings.aspectRatio as string)
      : typeof (renderJob as unknown as Record<string, unknown>).aspectRatio === "string"
      ? ((renderJob as unknown as Record<string, unknown>).aspectRatio as string)
      : null;

  const contentSnapshot = {
    title,
    caption: caption || "",
    tags: Array.isArray(tags) ? tags : [],
    videoUrl: finalVideoUrl,
    extraOptions: extraOptions || {},
    createdAt: new Date().toISOString(),
  };

  // 10. Create record with Prisma P2002 conflict handling
  try {
    return await prisma.socialPublishJob.create({
      data: {
        publishRequestId,
        activeLockKey,
        contentHash,
        projectId,
        renderJobId,
        socialAccountId,
        initiatedByAdminId: adminId,
        historicalPlatform,
        historicalAccountName,
        historicalAccountHandle,
        historicalAdminName,
        historicalAdminEmail,
        historicalProjectTitle,
        historicalVideoDuration,
        historicalVideoAspectRatio,
        contentSnapshot: contentSnapshot as Prisma.InputJsonValue,
        status: "PENDING",
        currentAttemptNumber: 1,
        progress: 0,
        stage: "QUEUED",
        isDeleted: false,
        retryCount: 0,
        maxRetries,
        leaseVersion: 1,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const target = (error.meta?.target as string[]) || [];
      const errorStr = String(error.message);

      if (target.includes("activeLockKey") || errorStr.includes("activeLockKey")) {
        const active = await prisma.socialPublishJob.findUnique({
          where: { activeLockKey },
        });
        throw new PublishConcurrencyConflictError(
          `An active publish job already exists for this render job and social account (Job ID: ${active?.id}, Status: ${active?.status}).`,
          {
            conflictType: "ACTIVE_LOCK_KEY",
            existingJobId: active?.id,
            activeLockKey,
          }
        );
      }

      if (target.includes("publishRequestId") || errorStr.includes("publishRequestId")) {
        const raceJob = await prisma.socialPublishJob.findUnique({
          where: { publishRequestId },
        });
        if (
          raceJob &&
          raceJob.initiatedByAdminId === adminId &&
          raceJob.projectId === projectId &&
          raceJob.renderJobId === renderJobId &&
          raceJob.socialAccountId === socialAccountId &&
          raceJob.contentHash === contentHash
        ) {
          return raceJob;
        }
        throw new PublishConcurrencyConflictError(
          `publishRequestId "${publishRequestId}" already exists with conflicting parameters.`,
          {
            conflictType: "REQUEST_ID_CONFLICT",
            existingJobId: raceJob?.id,
            publishRequestId,
          }
        );
      }
    }
    throw error;
  }
}

/* =====================================================================
 * Worker Lease Management & Heartbeats
 * ===================================================================== */

/**
 * Atomically claims a PENDING job for a worker using optimistic concurrency control.
 * Increments leaseVersion and creates SocialPublishAttempt for the current attempt.
 */
export async function claimPendingPublishJob(
  workerId: string,
  options?: {
    jobId?: string;
    leaseDurationSeconds?: number;
  }
): Promise<{ job: SocialPublishJob; attempt: SocialPublishAttempt } | null> {
  const leaseDurationSeconds = options?.leaseDurationSeconds ?? 300;
  const leaseExpiresAt = new Date(Date.now() + leaseDurationSeconds * 1000);

  return await prisma.$transaction(async (tx) => {
    // 1. Locate eligible pending job
    const job = await tx.socialPublishJob.findFirst({
      where: {
        ...(options?.jobId ? { id: options.jobId } : {}),
        status: "PENDING",
        isDeleted: false,
      },
      orderBy: { createdAt: "asc" },
    });

    if (!job) {
      return null;
    }

    // 2. Atomic conditional update on status and leaseVersion
    const updateResult = await tx.socialPublishJob.updateMany({
      where: {
        id: job.id,
        status: "PENDING",
        leaseVersion: job.leaseVersion,
      },
      data: {
        status: "CLAIMED",
        workerId,
        leaseExpiresAt,
        leaseVersion: { increment: 1 },
        lastHeartbeatAt: new Date(),
        startedAt: job.startedAt || new Date(),
        stage: "CLAIMED",
      },
    });

    if (updateResult.count === 0) {
      return null; // Lost the race to another concurrent worker
    }

    // 3. Create or claim the SocialPublishAttempt record
    const attempt = await tx.socialPublishAttempt.create({
      data: {
        jobId: job.id,
        attemptNumber: job.currentAttemptNumber,
        workerId,
        status: "CLAIMED",
        startedAt: new Date(),
      },
    });

    const refreshedJob = await tx.socialPublishJob.findUnique({
      where: { id: job.id },
    });

    return { job: refreshedJob!, attempt };
  });
}

/**
 * Extends the lease of an actively claimed/processing job.
 * Enforces workerId ownership, unexpired lease, and expected leaseVersion.
 */
export async function renewPublishJobLease(
  jobId: string,
  workerId: string,
  expectedLeaseVersion: number,
  extensionSeconds: number = 300
): Promise<SocialPublishJob> {
  const now = new Date();
  const newLeaseExpiresAt = new Date(Date.now() + extensionSeconds * 1000);

  const updated = await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }

    if (job.workerId !== workerId) {
      throw new OptimisticLeaseLostError(
        `Worker "${workerId}" does not own job "${jobId}" (currently held by "${job.workerId}").`,
        { jobId, workerId, expectedVersion: expectedLeaseVersion, actualVersion: job.leaseVersion }
      );
    }

    if (job.leaseExpiresAt && new Date(job.leaseExpiresAt).getTime() <= now.getTime()) {
      throw new OptimisticLeaseLostError(
        `Cannot renew lease: worker "${workerId}" lease on job "${jobId}" has expired at ${job.leaseExpiresAt.toISOString()}.`,
        { jobId, workerId, expectedVersion: expectedLeaseVersion, actualVersion: job.leaseVersion }
      );
    }

    if (job.leaseVersion !== expectedLeaseVersion) {
      throw new OptimisticLeaseLostError(
        `Lease version mismatch on job "${jobId}": expected ${expectedLeaseVersion}, got ${job.leaseVersion}.`,
        { jobId, workerId, expectedVersion: expectedLeaseVersion, actualVersion: job.leaseVersion }
      );
    }

    const updateRes = await tx.socialPublishJob.updateMany({
      where: {
        id: jobId,
        workerId,
        leaseVersion: expectedLeaseVersion,
        leaseExpiresAt: { gt: now },
      },
      data: {
        leaseExpiresAt: newLeaseExpiresAt,
        leaseVersion: { increment: 1 },
        lastHeartbeatAt: now,
      },
    });

    if (updateRes.count === 0) {
      throw new OptimisticLeaseLostError(
        `Lease renewal failed: worker does not hold a valid active lease on job "${jobId}".`,
        { jobId, workerId, expectedVersion: expectedLeaseVersion, actualVersion: job.leaseVersion }
      );
    }

    return await tx.socialPublishJob.findUnique({ where: { id: jobId } });
  });

  return updated!;
}

/**
 * Worker heartbeat update. Updates lastHeartbeatAt if the worker holds an active, unexpired lease.
 */
export async function heartbeatPublishJob(
  jobId: string,
  workerId: string,
  expectedLeaseVersion?: number
): Promise<void> {
  const now = new Date();
  const job = await prisma.socialPublishJob.findUnique({ where: { id: jobId } });
  if (!job) {
    throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
  }

  if (job.workerId !== workerId) {
    throw new OptimisticLeaseLostError(
      `Heartbeat rejected: worker "${workerId}" is not assigned to job "${jobId}" (currently held by "${job.workerId}").`,
      { jobId, workerId }
    );
  }

  if (job.status !== "CLAIMED" && job.status !== "PROCESSING") {
    throw new OptimisticLeaseLostError(
      `Heartbeat rejected: job "${jobId}" is in status "${job.status}", not active.`,
      { jobId, workerId }
    );
  }

  if (job.leaseExpiresAt && new Date(job.leaseExpiresAt).getTime() <= now.getTime()) {
    throw new OptimisticLeaseLostError(
      `Heartbeat rejected: worker "${workerId}" lease on job "${jobId}" has expired.`,
      { jobId, workerId }
    );
  }

  if (expectedLeaseVersion !== undefined && job.leaseVersion !== expectedLeaseVersion) {
    throw new OptimisticLeaseLostError(
      `Heartbeat rejected: lease version mismatch on job "${jobId}": expected ${expectedLeaseVersion}, got ${job.leaseVersion}.`,
      { jobId, workerId, expectedVersion: expectedLeaseVersion, actualVersion: job.leaseVersion }
    );
  }

  await prisma.socialPublishJob.update({
    where: { id: jobId },
    data: { lastHeartbeatAt: now },
  });
}

/**
 * Updates worker progress and execution stage. Automatically transitions CLAIMED -> PROCESSING.
 * Rejects stale workers whose lease has expired or whose version does not match.
 */
export async function updatePublishJobProgress(
  jobId: string,
  workerId: string,
  progress: number,
  stage?: string,
  expectedLeaseVersion?: number
): Promise<SocialPublishJob> {
  const now = new Date();
  const job = await prisma.socialPublishJob.findUnique({ where: { id: jobId } });
  if (!job) {
    throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
  }

  if (job.workerId !== workerId) {
    throw new OptimisticLeaseLostError(
      `Progress update rejected: worker "${workerId}" does not own job "${jobId}" (held by "${job.workerId}").`,
      { jobId, workerId }
    );
  }

  if (job.status !== "CLAIMED" && job.status !== "PROCESSING") {
    throw new OptimisticLeaseLostError(
      `Progress update rejected: job "${jobId}" is in status "${job.status}", not active.`,
      { jobId, workerId }
    );
  }

  if (job.leaseExpiresAt && new Date(job.leaseExpiresAt).getTime() <= now.getTime()) {
    throw new OptimisticLeaseLostError(
      `Progress update rejected: worker "${workerId}" lease on job "${jobId}" has expired.`,
      { jobId, workerId }
    );
  }

  if (expectedLeaseVersion !== undefined && job.leaseVersion !== expectedLeaseVersion) {
    throw new OptimisticLeaseLostError(
      `Progress update rejected: lease version mismatch on job "${jobId}": expected ${expectedLeaseVersion}, got ${job.leaseVersion}.`,
      { jobId, workerId, expectedVersion: expectedLeaseVersion, actualVersion: job.leaseVersion }
    );
  }

  const nextStatus: SocialPublishJobStatus =
    job.status === "CLAIMED" ? "PROCESSING" : job.status;

  return await prisma.socialPublishJob.update({
    where: { id: jobId },
    data: {
      progress: Math.min(100, Math.max(0, progress)),
      stage: stage || job.stage,
      status: nextStatus,
      lastHeartbeatAt: now,
    },
  });
}

/* =====================================================================
 * Execution Markers: Stage A (Dispatch Intent) & Stage B (Platform Session)
 * ===================================================================== */

/**
 * Stage A: Records external dispatch intent prior to executing external network call.
 * This marker prevents unsafe automated retries if the worker crashes mid-network dispatch.
 */
export async function recordPublishAttemptDispatch(
  params: RecordDispatchParams
): Promise<SocialPublishAttempt> {
  const { jobId, attemptNumber, workerId, dispatchOperation, dispatchedAt } = params;

  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job || job.workerId !== workerId) {
      throw new OptimisticLeaseLostError(
        `Dispatch record rejected: worker "${workerId}" is not assigned to job "${jobId}".`,
        { jobId, workerId }
      );
    }

    if (job.status !== "CLAIMED" && job.status !== "PROCESSING") {
      throw new OptimisticLeaseLostError(
        `Dispatch record rejected: job "${jobId}" is in status "${job.status}", not active.`,
        { jobId, workerId }
      );
    }

    if (job.leaseExpiresAt && new Date(job.leaseExpiresAt).getTime() <= Date.now()) {
      throw new OptimisticLeaseLostError(
        `Dispatch record rejected: worker lease on job "${jobId}" has expired.`,
        { jobId, workerId }
      );
    }

    const attempt = await tx.socialPublishAttempt.update({
      where: {
        jobId_attemptNumber: {
          jobId,
          attemptNumber,
        },
      },
      data: {
        dispatchOperation,
        dispatchedAt: dispatchedAt || new Date(),
        status: "PROCESSING",
      },
    });

    if (job.status === "CLAIMED") {
      await tx.socialPublishJob.update({
        where: { id: jobId },
        data: { status: "PROCESSING", stage: `DISPATCH:${dispatchOperation}` },
      });
    }

    return attempt;
  });
}

/**
 * Stage B: Records platform session identifier (e.g., container ID, resumable upload URI)
 * with transparent AES-256-GCM encryption of sensitive session payload.
 */
export async function recordPublishAttemptSession(
  params: RecordSessionParams
): Promise<SocialPublishAttempt> {
  const { jobId, attemptNumber, workerId, platformExternalId, sessionData } = params;

  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job || job.workerId !== workerId) {
      throw new OptimisticLeaseLostError(
        `Session record rejected: worker "${workerId}" is not assigned to job "${jobId}".`,
        { jobId, workerId }
      );
    }

    if (job.status !== "CLAIMED" && job.status !== "PROCESSING") {
      throw new OptimisticLeaseLostError(
        `Session record rejected: job "${jobId}" is in status "${job.status}", not active.`,
        { jobId, workerId }
      );
    }

    if (job.leaseExpiresAt && new Date(job.leaseExpiresAt).getTime() <= Date.now()) {
      throw new OptimisticLeaseLostError(
        `Session record rejected: worker lease on job "${jobId}" has expired.`,
        { jobId, workerId }
      );
    }

    let encryptedSessionData: string | null = null;
    if (sessionData) {
      const rawString =
        typeof sessionData === "string" ? sessionData : JSON.stringify(sessionData);
      encryptedSessionData = encryptToken(rawString);
    }

    return await tx.socialPublishAttempt.update({
      where: {
        jobId_attemptNumber: {
          jobId,
          attemptNumber,
        },
      },
      data: {
        platformExternalId: platformExternalId || null,
        ...(encryptedSessionData ? { encryptedSessionData } : {}),
      },
    });
  });
}

/* =====================================================================
 * Invariant-Guarded Publication & Terminal Transitions
 * ===================================================================== */

/**
 * Invariant publication transition.
 * Requires verificationType (API_VERIFIED | ADMIN_ATTESTED), non-empty platformPostId and publishedUrl.
 * Updates job to PUBLISHED, clears activeLockKey to null, marks attempt SUCCEEDED, and creates
 * resolution audit log when admin-attested.
 */
export async function transitionJobToPublished(
  params: TransitionJobToPublishedParams
): Promise<SocialPublishJob> {
  const {
    jobId,
    workerId,
    expectedLeaseVersion,
    expectedAttemptNumber,
    verificationType,
    platformPostId,
    publishedUrl,
    adminId,
    resolutionNotes,
  } = params;

  // 1. Invariant validation: verificationType
  if (
    !verificationType ||
    (verificationType !== "API_VERIFIED" && verificationType !== "ADMIN_ATTESTED")
  ) {
    throw new JobValidationError(
      "verificationType is required and must be either API_VERIFIED or ADMIN_ATTESTED."
    );
  }

  // 2. Invariant validation: platformPostId
  const cleanPostId = typeof platformPostId === "string" ? platformPostId.trim() : "";
  if (!cleanPostId) {
    throw new JobValidationError("platformPostId is required and cannot be empty to mark job PUBLISHED.");
  }

  // 3. Invariant validation: publishedUrl
  const cleanPublishedUrl = typeof publishedUrl === "string" ? publishedUrl.trim() : "";
  if (!cleanPublishedUrl) {
    throw new JobValidationError("publishedUrl is required and cannot be empty to mark job PUBLISHED.");
  }

  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({
      where: { id: jobId },
    });
    if (!job) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }

    // Idempotent return if already published
    if (job.status === "PUBLISHED") {
      return job;
    }

    // Invariant checks on invocation context
    if (verificationType === "API_VERIFIED") {
      if (!workerId) {
        throw new JobValidationError("workerId is required when verificationType is API_VERIFIED.");
      }
    } else if (verificationType === "ADMIN_ATTESTED") {
      if (!adminId) {
        throw new JobValidationError("adminId is required when verificationType is ADMIN_ATTESTED.");
      }
      const adminUser = await tx.user.findUnique({ where: { id: adminId } });
      if (!adminUser) {
        throw new JobValidationError(`Authorized administrator with ID "${adminId}" not found.`);
      }
    }

    // Worker lease validation when invoked by a worker
    if (workerId) {
      if (job.workerId !== workerId) {
        throw new OptimisticLeaseLostError(
          `Worker "${workerId}" does not own job "${jobId}" (held by "${job.workerId}").`,
          { jobId, workerId }
        );
      }
      if (expectedLeaseVersion !== undefined && job.leaseVersion !== expectedLeaseVersion) {
        throw new OptimisticLeaseLostError(
          `Lease version mismatch on job "${jobId}": expected ${expectedLeaseVersion}, got ${job.leaseVersion}.`,
          { jobId, workerId, expectedVersion: expectedLeaseVersion, actualVersion: job.leaseVersion }
        );
      }
      if (job.leaseExpiresAt && new Date(job.leaseExpiresAt).getTime() < Date.now()) {
        throw new OptimisticLeaseLostError(
          `Worker lease expired at ${job.leaseExpiresAt.toISOString()}. Cannot mark job PUBLISHED with stale lease.`,
          { jobId, workerId }
        );
      }
    }

    const attemptNumber = expectedAttemptNumber ?? job.currentAttemptNumber;

    // Verify target attempt exists and is in allowed status
    const attempt = await tx.socialPublishAttempt.findUnique({
      where: {
        jobId_attemptNumber: {
          jobId,
          attemptNumber,
        },
      },
    });
    if (verificationType === "API_VERIFIED") {
      if (!attempt) {
        throw new JobValidationError(`Attempt ${attemptNumber} for job "${jobId}" not found.`);
      }
      if (attempt.status !== "CLAIMED" && attempt.status !== "PROCESSING") {
        throw new JobValidationError(
          `Attempt ${attemptNumber} is in status "${attempt.status}". Cannot transition to SUCCEEDED via API_VERIFIED unless CLAIMED or PROCESSING.`
        );
      }
    }

    // 4. Update SocialPublishJob and clear activeLockKey
    const updatedJob = await tx.socialPublishJob.update({
      where: { id: jobId },
      data: {
        status: "PUBLISHED",
        verificationType,
        platformPostId: cleanPostId,
        publishedUrl: cleanPublishedUrl,
        activeLockKey: null, // Released
        progress: 100,
        stage: "PUBLISHED",
        completedAt: new Date(),
      },
    });

    // 5. Update attempt to SUCCEEDED
    await tx.socialPublishAttempt.updateMany({
      where: {
        jobId,
        attemptNumber,
      },
      data: {
        status: "SUCCEEDED",
        platformPostId: cleanPostId,
        publishedUrl: cleanPublishedUrl,
        completedAt: new Date(),
      },
    });

    // 6. If ADMIN_ATTESTED, record audit resolution
    if (verificationType === "ADMIN_ATTESTED") {
      let resolvedByAdminName: string | null = null;
      if (adminId) {
        const adminUser = await tx.user.findUnique({ where: { id: adminId } });
        resolvedByAdminName = adminUser?.name || null;
      }

      await tx.socialPublishResolution.create({
        data: {
          jobId,
          resolvedByAdminId: adminId || null,
          historicalResolvedByAdminName: resolvedByAdminName,
          resolutionType: "RESOLVE_AS_PUBLISHED",
          verificationType: "ADMIN_ATTESTED",
          suppliedPostUrlOrId: cleanPublishedUrl || cleanPostId,
          resolutionNotes: resolutionNotes || "Admin attested publication outcome",
          attemptNumberAtResolution: attemptNumber,
        },
      });
    }

    return updatedJob;
  });
}

/**
 * Handles explicit failure of a publishing attempt.
 * If retryable and retry count is below maxRetries, job returns to PENDING (retaining lock).
 * If non-retryable or retries exhausted, job transitions to FAILED and clears activeLockKey.
 */
export async function failPublishAttempt(
  params: FailPublishAttemptParams
): Promise<SocialPublishJob> {
  const { jobId, attemptNumber, workerId, errorMessage, errorDetails, isRetryable = false } = params;

  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }

    if (job.workerId && job.workerId !== workerId) {
      throw new OptimisticLeaseLostError(
        `Fail attempt rejected: worker "${workerId}" does not own job "${jobId}".`,
        { jobId, workerId }
      );
    }
    if (job.status !== "CLAIMED" && job.status !== "PROCESSING") {
      throw new OptimisticLeaseLostError(
        `Fail attempt rejected: job "${jobId}" is in status "${job.status}", not active.`,
        { jobId, workerId }
      );
    }

    // 1. Mark attempt FAILED
    await tx.socialPublishAttempt.updateMany({
      where: { jobId, attemptNumber },
      data: {
        status: "FAILED",
        errorMessage,
        errorDetails: errorDetails
          ? (typeof errorDetails === "object" ? (errorDetails as Prisma.InputJsonValue) : JSON.stringify(errorDetails))
          : undefined,
        completedAt: new Date(),
      },
    });

    // 2. Decide job outcome
    const shouldRetry = isRetryable && job.retryCount < job.maxRetries;

    if (shouldRetry) {
      return await tx.socialPublishJob.update({
        where: { id: jobId },
        data: {
          status: "PENDING",
          currentAttemptNumber: { increment: 1 },
          retryCount: { increment: 1 },
          workerId: null,
          leaseExpiresAt: null,
          stage: "RETRY_PENDING",
          // activeLockKey RETAINED
        },
      });
    }

    // Terminal failure: release lock
    return await tx.socialPublishJob.update({
      where: { id: jobId },
      data: {
        status: "FAILED",
        activeLockKey: null, // Released on terminal failure
        workerId: null,
        leaseExpiresAt: null,
        stage: "FAILED",
        completedAt: new Date(),
      },
    });
  });
}

/**
 * Aborts an attempt with an ambiguous outcome (e.g. timeout during network call).
 * Moves attempt to ABORTED_AMBIGUOUS and job to UNKNOWN_OUTCOME.
 * CRITICAL: RETAINS activeLockKey to prevent duplicate publications until manual reconciliation.
 */
export async function abortPublishAttemptAmbiguous(
  params: AbortAmbiguousParams
): Promise<SocialPublishJob> {
  const { jobId, attemptNumber, workerId, reason, errorDetails } = params;

  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }

    if (job.workerId && job.workerId !== workerId) {
      throw new OptimisticLeaseLostError(
        `Abort attempt rejected: worker "${workerId}" does not own job "${jobId}".`,
        { jobId, workerId }
      );
    }
    if (job.status !== "CLAIMED" && job.status !== "PROCESSING") {
      throw new OptimisticLeaseLostError(
        `Abort attempt rejected: job "${jobId}" is in status "${job.status}", not active.`,
        { jobId, workerId }
      );
    }

    // 1. Mark attempt ABORTED_AMBIGUOUS
    await tx.socialPublishAttempt.updateMany({
      where: { jobId, attemptNumber },
      data: {
        status: "ABORTED_AMBIGUOUS",
        errorMessage: reason,
        errorDetails: errorDetails
          ? (typeof errorDetails === "object" ? (errorDetails as Prisma.InputJsonValue) : JSON.stringify(errorDetails))
          : undefined,
        completedAt: new Date(),
      },
    });

    // 2. Move job to UNKNOWN_OUTCOME, clearing worker lease but RETAINING activeLockKey
    return await tx.socialPublishJob.update({
      where: { id: jobId },
      data: {
        status: "UNKNOWN_OUTCOME",
        stage: "AMBIGUOUS_OUTCOME",
        workerId: null,
        leaseExpiresAt: null,
        // activeLockKey is NOT cleared! Retained for mutual exclusion.
      },
    });
  });
}

/* =====================================================================
 * Worker Recovery Procedure
 * ===================================================================== */

/**
 * Recovers stale publish jobs whose worker lease has expired.
 * Differentiates jobs with Stage A dispatch markers (moved to UNKNOWN_OUTCOME)
 * from jobs without dispatch markers (safely reset to PENDING for retry).
 */
export async function recoverStalePublishJobs(options?: {
  staleThresholdMs?: number;
}): Promise<{ recovered: number; movedToUnknown: number }> {
  const now = new Date();
  let recovered = 0;
  let movedToUnknown = 0;

  const staleJobs = await prisma.socialPublishJob.findMany({
    where: {
      status: { in: ["CLAIMED", "PROCESSING"] },
      leaseExpiresAt: { lte: now },
      isDeleted: false,
    },
    include: {
      attempts: true,
    },
  });

  for (const job of staleJobs) {
    const latestAttempt = job.attempts.find(
      (a) => a.attemptNumber === job.currentAttemptNumber
    );

    // If dispatch intent was marked, an external network call was initiated:
    // we cannot assume it failed or succeeded without reconciliation -> UNKNOWN_OUTCOME.
    if (latestAttempt?.dispatchOperation) {
      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: job.currentAttemptNumber,
        workerId: job.workerId || "recovery-worker",
        reason:
          "Worker lease expired after dispatch intent marker was recorded. Moved to UNKNOWN_OUTCOME for manual admin reconciliation.",
      });
      movedToUnknown++;
    } else {
      // No external call was made. Safe to auto-retry if retryCount < maxRetries.
      if (job.retryCount < job.maxRetries) {
        await prisma.$transaction(async (tx) => {
          if (latestAttempt) {
            await tx.socialPublishAttempt.update({
              where: { id: latestAttempt.id },
              data: {
                status: "FAILED",
                errorMessage: "Worker lease expired without dispatch intent.",
                completedAt: new Date(),
              },
            });
          }

          await tx.socialPublishJob.update({
            where: { id: job.id },
            data: {
              status: "PENDING",
              currentAttemptNumber: { increment: 1 },
              workerId: null,
              leaseExpiresAt: null,
              retryCount: { increment: 1 },
              stage: "RETRY_AFTER_LEASE_EXPIRY",
            },
          });
        });
        recovered++;
      } else {
        // Exceeded maxRetries: move to terminal FAILED and release lock
        await prisma.$transaction(async (tx) => {
          if (latestAttempt) {
            await tx.socialPublishAttempt.update({
              where: { id: latestAttempt.id },
              data: {
                status: "FAILED",
                errorMessage: "Worker lease expired; max retries exceeded.",
                completedAt: new Date(),
              },
            });
          }

          await tx.socialPublishJob.update({
            where: { id: job.id },
            data: {
              status: "FAILED",
              activeLockKey: null, // Released
              workerId: null,
              leaseExpiresAt: null,
              stage: "FAILED_MAX_RETRIES",
              completedAt: new Date(),
            },
          });
        });
        recovered++;
      }
    }
  }

  return { recovered, movedToUnknown };
}

/* =====================================================================
 * Manual Resolution Primitives
 * ===================================================================== */

/**
 * Admin resolution: Marks an UNKNOWN_OUTCOME or FAILED job as PUBLISHED with admin attestation.
 * Releases activeLockKey and records resolution audit log.
 */
export async function resolvePublishJobAsPublished(
  params: ResolveAsPublishedParams
): Promise<SocialPublishJob> {
  const { jobId, adminId, suppliedPostUrlOrId, resolutionNotes, platformPostId, publishedUrl } = params;

  const job = await prisma.socialPublishJob.findUnique({ where: { id: jobId } });
  if (!job) {
    throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
  }

  if (job.status !== "UNKNOWN_OUTCOME" && job.status !== "FAILED") {
    throw new JobValidationError(
      `Job with status "${job.status}" cannot be resolved as published. Must be UNKNOWN_OUTCOME or FAILED.`
    );
  }

  const finalPostId = platformPostId || suppliedPostUrlOrId;
  const finalPublishedUrl = publishedUrl || suppliedPostUrlOrId;

  return await transitionJobToPublished({
    jobId,
    adminId,
    verificationType: "ADMIN_ATTESTED",
    platformPostId: finalPostId,
    publishedUrl: finalPublishedUrl,
    resolutionNotes,
  });
}

/**
 * Admin resolution: Confirms that post was NOT published externally and resets job for a safe retry.
 * Creates an immutable SocialPublishResolution record, increments attemptNumber, resets status
 * to PENDING, and preserves publishRequestId, contentHash, and activeLockKey.
 */
export async function confirmNotPublishedAndRetry(
  params: ConfirmNotPublishedAndRetryParams
): Promise<SocialPublishJob> {
  const { jobId, adminId, resolutionNotes } = params;

  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }

    if (job.status !== "UNKNOWN_OUTCOME" && job.status !== "FAILED") {
      throw new JobValidationError(
        `Cannot retry job with status "${job.status}". Must be UNKNOWN_OUTCOME or FAILED.`
      );
    }

    const admin = await tx.user.findUnique({ where: { id: adminId } });

    // 1. Create immutable audit resolution record
    await tx.socialPublishResolution.create({
      data: {
        jobId,
        resolvedByAdminId: adminId,
        historicalResolvedByAdminName: admin?.name || null,
        resolutionType: "CONFIRMED_NOT_PUBLISHED_RETRY",
        verificationType: null,
        suppliedPostUrlOrId: null,
        resolutionNotes,
        attemptNumberAtResolution: job.currentAttemptNumber,
      },
    });

    const nextAttemptNumber = job.currentAttemptNumber + 1;

    // 2. Reset job to PENDING with next attempt number and incremented leaseVersion
    // PRESERVES activeLockKey, publishRequestId, and contentHash
    return await tx.socialPublishJob.update({
      where: { id: jobId },
      data: {
        status: "PENDING",
        currentAttemptNumber: nextAttemptNumber,
        workerId: null,
        leaseExpiresAt: null,
        leaseVersion: { increment: 1 },
        progress: 0,
        stage: "PENDING_RETRY",
      },
    });
  });
}

/**
 * Admin action: re-queues a FAILED job so the worker tries it again.
 *
 * A FAILED job has already released its activeLockKey, so the lock is re-acquired here
 * (atomically, via the unique index) before the job returns to PENDING. If another active
 * job now exists for the same render job + account, the retry is refused rather than risking
 * a duplicate post. Only FAILED jobs qualify: UNKNOWN_OUTCOME needs a human to check the
 * platform first (see confirmNotPublishedAndRetry).
 *
 * retryCount is reset so the fresh run gets its full automatic-retry budget, and the attempt
 * number advances so earlier attempt rows are kept as history.
 */
export async function retryFailedPublishJob(params: {
  jobId: string;
  adminId: number;
}): Promise<SocialPublishJob> {
  const { jobId, adminId } = params;

  const job = await prisma.socialPublishJob.findUnique({ where: { id: jobId } });
  if (!job || job.isDeleted) {
    throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
  }
  if (job.status !== "FAILED") {
    throw new JobValidationError(
      `Cannot retry publish job with status "${job.status}". Only FAILED jobs can be retried.`
    );
  }
  if (!job.renderJobId || !job.socialAccountId) {
    throw new JobValidationError(
      "Cannot retry: the video render or the social account for this job no longer exists. Create a new publishing dispatch instead."
    );
  }

  const account = await prisma.socialMediaAccount.findUnique({
    where: { id: job.socialAccountId },
  });
  if (!account) {
    throw new JobValidationError("Cannot retry: the social account for this job no longer exists.");
  }
  if (account.status !== "CONNECTED") {
    throw new JobValidationError(
      `Cannot retry: social account "${account.platformAccountName || account.id}" is not connected (status: ${account.status}). Reconnect it first.`
    );
  }
  if (account.connectedByAdminId !== adminId) {
    throw new JobValidationError("Unauthorized: Admin does not own this connected social account.");
  }

  const activeLockKey = `${job.renderJobId}_${job.socialAccountId}`;
  const admin = await prisma.user.findUnique({ where: { id: adminId } });

  try {
    return await prisma.$transaction(async (tx) => {
      // Guarded on FAILED so two concurrent retries cannot both succeed.
      const requeued = await tx.socialPublishJob.updateMany({
        where: { id: jobId, status: "FAILED" },
        data: {
          status: "PENDING",
          activeLockKey, // Unique index: throws P2002 if another job holds the lock
          currentAttemptNumber: job.currentAttemptNumber + 1,
          retryCount: 0,
          leaseVersion: { increment: 1 },
          workerId: null,
          leaseExpiresAt: null,
          lastHeartbeatAt: null,
          progress: 0,
          stage: "PENDING_RETRY",
          completedAt: null,
        },
      });
      if (requeued.count !== 1) {
        throw new JobValidationError(
          "Cannot retry publish job: its status changed before the retry completed."
        );
      }

      await tx.socialPublishResolution.create({
        data: {
          jobId,
          resolvedByAdminId: adminId,
          historicalResolvedByAdminName: admin?.name || null,
          resolutionType: "CONFIRMED_NOT_PUBLISHED_RETRY",
          verificationType: null,
          suppliedPostUrlOrId: null,
          resolutionNotes: "Manual retry of a FAILED job from Publishing History.",
          attemptNumberAtResolution: job.currentAttemptNumber,
        },
      });

      const updated = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
      if (!updated) {
        throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
      }
      return updated;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const active = await prisma.socialPublishJob.findUnique({ where: { activeLockKey } });
      throw new PublishConcurrencyConflictError(
        `Cannot retry: another publish job is already active for this video and account (Job ID: ${active?.id}, Status: ${active?.status}).`,
        { conflictType: "ACTIVE_LOCK_KEY", existingJobId: active?.id, activeLockKey }
      );
    }
    throw error;
  }
}

/**
 * Cancels a job and clears the activeLockKey.
 * Cancellation is ONLY permitted when the job is in PENDING status.
 * Rejects jobs in CLAIMED, PROCESSING, UNKNOWN_OUTCOME, PUBLISHED, FAILED, or CANCELLED.
 */
export async function cancelPublishJob(
  params: CancelPublishJobParams
): Promise<SocialPublishJob> {
  const { jobId, reason } = params;

  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }

    if (job.status !== "PENDING") {
      throw new JobValidationError(
        `Cannot cancel publish job with status "${job.status}". Cancellation is only permitted when status is PENDING.`
      );
    }

    // The status check above is a plain read, so a worker may claim the job before this
    // write lands. Re-check PENDING in the write itself so a claimed job is never
    // overwritten (which would leave a worker publishing a "cancelled" job).
    const cancelled = await tx.socialPublishJob.updateMany({
      where: { id: jobId, status: "PENDING" },
      data: {
        status: "CANCELLED",
        activeLockKey: null, // Released atomically
        workerId: null,
        leaseExpiresAt: null,
        stage: reason || "CANCELLED_BY_ADMIN",
        completedAt: new Date(),
      },
    });
    if (cancelled.count !== 1) {
      throw new JobValidationError(
        "Cannot cancel publish job: it was claimed by a worker before the cancellation completed."
      );
    }

    const updated = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!updated) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }
    return updated;
  });
}

/**
 * Soft deletes a publish job, preserving full audit history.
 * Rejects soft deletion while actively executing (CLAIMED or PROCESSING).
 * If in UNKNOWN_OUTCOME, activeLockKey is RETAINED to prevent duplicate publishing.
 */
export async function softDeletePublishJob(
  jobId: string,
  _adminId: number
): Promise<SocialPublishJob> {
  return await prisma.$transaction(async (tx) => {
    const job = await tx.socialPublishJob.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new JobValidationError(`SocialPublishJob "${jobId}" not found.`);
    }

    if (job.status === "CLAIMED" || job.status === "PROCESSING") {
      throw new JobValidationError(
        `Cannot delete publish job while active (status: "${job.status}"). Wait for worker to finish or recover.`
      );
    }

    // Critical safety: UNKNOWN_OUTCOME must retain activeLockKey to prevent duplicate publishing!
    const retainLock = job.status === "UNKNOWN_OUTCOME";

    return await tx.socialPublishJob.update({
      where: { id: jobId },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
        ...(retainLock ? {} : { activeLockKey: null }),
      },
    });
  });
}

/* =====================================================================
 * Query & Read Helpers
 * ===================================================================== */

/**
 * Retrieves a SocialPublishJob by ID, optionally including attempts and resolutions.
 */
export async function getSocialPublishJobById(
  id: string,
  includeAttempts: boolean = true
): Promise<SocialPublishJobWithAttempts | null> {
  return (await prisma.socialPublishJob.findUnique({
    where: { id },
    include: {
      attempts: includeAttempts,
      resolutions: true,
    },
  })) as SocialPublishJobWithAttempts | null;
}

/**
 * Lists social publish jobs with filtering and pagination. Excludes soft-deleted jobs by default.
 */
export async function listSocialPublishJobs(
  params: ListSocialPublishJobsParams = {}
): Promise<{ jobs: SocialPublishJob[]; total: number }> {
  const {
    adminId,
    projectId,
    renderJobId,
    platform,
    status,
    includeDeleted = false,
    skip = 0,
    take = 50,
  } = params;

  const where: Prisma.SocialPublishJobWhereInput = {
    isDeleted: includeDeleted ? undefined : false,
    ...(adminId ? { initiatedByAdminId: adminId } : {}),
    ...(projectId ? { projectId } : {}),
    ...(renderJobId ? { renderJobId } : {}),
    ...(platform ? { historicalPlatform: platform } : {}),
    ...(status
      ? Array.isArray(status)
        ? { status: { in: status } }
        : { status }
      : {}),
  };

  try {
    const [jobs, total] = await Promise.all([
      prisma.socialPublishJob.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
      }),
      prisma.socialPublishJob.count({ where }),
    ]);

    return { jobs, total };
  } catch (error: any) {
    if (error?.code === "P2021" || error?.name === "PrismaClientKnownRequestError") {
      console.warn(
        "listSocialPublishJobs: SocialPublishJob table not accessible (P2021). Returning empty list.",
        error?.message
      );
      return { jobs: [], total: 0 };
    }
    throw error;
  }
}

/**
 * Returns the error message of the most recent failed attempt for each given job
 * (truncated), keyed by job ID. Jobs without a recorded error are omitted.
 */
export async function getLastAttemptErrors(jobIds: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (jobIds.length === 0) return result;

  const attempts = await prisma.socialPublishAttempt.findMany({
    where: { jobId: { in: jobIds }, errorMessage: { not: null } },
    orderBy: { attemptNumber: "desc" },
    select: { jobId: true, errorMessage: true },
  });
  for (const a of attempts) {
    if (a.errorMessage && !result.has(a.jobId)) {
      result.set(a.jobId, a.errorMessage.slice(0, 300));
    }
  }
  return result;
}

/**
 * Finds the currently active publish job for a given render job and social account, if any.
 */
export async function getActivePublishJobForTarget(
  renderJobId: string,
  socialAccountId: string
): Promise<SocialPublishJob | null> {
  const activeLockKey = `${renderJobId}_${socialAccountId}`;
  return await prisma.socialPublishJob.findUnique({
    where: { activeLockKey },
  });
}
