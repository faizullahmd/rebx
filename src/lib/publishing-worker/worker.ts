import "server-only";

import { prisma } from "@/lib/prisma";
import { decryptToken } from "@/lib/security/encryption";
import {
  claimPendingPublishJob,
  updatePublishJobProgress,
  recordPublishAttemptDispatch,
  recordPublishAttemptSession,
  transitionJobToPublished,
  failPublishAttempt,
  abortPublishAttemptAmbiguous,
  OptimisticLeaseLostError,
} from "@/lib/data/social-publishing";
import {
  AdapterNotRegisteredError,
  AmbiguousPublishError,
  PublishRetryableError,
  type PublishingWorkerConfig,
  type WorkerLogger,
  type SocialPublishJob,
  type SocialPublishAttempt,
  type PublishContext,
} from "./types";
import {
  PublishingAdapterRegistry,
  createDefaultAdapterRegistry,
} from "./adapter-registry";
import { PublishingAssetService } from "./asset-service";
import { PublishingLeaseManager } from "./lease-manager";
import { PublishingRecoveryRunner } from "./recovery-runner";

export interface SocialPublishingWorkerDependencies {
  adapterRegistry?: PublishingAdapterRegistry;
  assetService?: PublishingAssetService;
  leaseManager?: PublishingLeaseManager;
  recoveryRunner?: PublishingRecoveryRunner;
  logger?: WorkerLogger;
}

export function createDefaultWorkerConfig(
  overrides?: Partial<PublishingWorkerConfig>
): PublishingWorkerConfig {
  return {
    workerId: overrides?.workerId || `rebx-publish-worker-${Math.random().toString(36).slice(2, 8)}`,
    pollIntervalMs: overrides?.pollIntervalMs ?? 5000,
    emptyQueueBackoffMs: overrides?.emptyQueueBackoffMs ?? 5000,
    leaseDurationSeconds: overrides?.leaseDurationSeconds ?? 300,
    heartbeatIntervalMs: overrides?.heartbeatIntervalMs ?? 15000,
    leaseRenewalIntervalMs: overrides?.leaseRenewalIntervalMs ?? 60000,
    maxConcurrentJobs: overrides?.maxConcurrentJobs ?? 1,
    shutdownGracePeriodMs: overrides?.shutdownGracePeriodMs ?? 15000,
    signedUrlExpiresInSeconds: overrides?.signedUrlExpiresInSeconds ?? 900,
    recoveryIntervalMs: overrides?.recoveryIntervalMs ?? 60000,
    recoveryEnabled: overrides?.recoveryEnabled ?? true,
    staleThresholdMs: overrides?.staleThresholdMs,
  };
}

export class DefaultConsoleLogger implements WorkerLogger {
  private readonly workerId: string;

  constructor(workerId: string) {
    this.workerId = workerId;
  }

  public info(message: string, meta?: Record<string, unknown>): void {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        workerId: this.workerId,
        message,
        ...meta,
      })
    );
  }

  public warn(message: string, meta?: Record<string, unknown>): void {
    console.warn(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "warn",
        workerId: this.workerId,
        message,
        ...meta,
      })
    );
  }

  public error(message: string, meta?: Record<string, unknown>): void {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        workerId: this.workerId,
        message,
        ...meta,
      })
    );
  }

  public debug(message: string, meta?: Record<string, unknown>): void {
    if (process.env.DEBUG === "true" || process.env.NODE_ENV === "development") {
      console.debug(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: "debug",
          workerId: this.workerId,
          message,
          ...meta,
        })
      );
    }
  }
}

/**
 * Background Publishing Worker Engine
 *
 * Implements the lifecycle for processing social publishing jobs:
 * 1. Atomic claiming via `claimPendingPublishJob()`.
 * 2. Background lease renewal and heartbeat maintenance.
 * 3. Secure video asset preparation (DigitalOcean Spaces / local private storage).
 * 4. Delegation to platform adapter registry (Phase 3B enforces strict adapter boundary).
 * 5. Deterministic progress reporting and execution markers.
 * 6. Explicit failure and ambiguous outcome handling.
 * 7. Safe graceful shutdown on SIGINT/SIGTERM without prematurely clearing locks.
 */
export class SocialPublishingWorker {
  public readonly config: PublishingWorkerConfig;
  public readonly logger: WorkerLogger;
  public readonly adapterRegistry: PublishingAdapterRegistry;
  public readonly assetService: PublishingAssetService;
  public readonly leaseManager: PublishingLeaseManager;
  public readonly recoveryRunner?: PublishingRecoveryRunner;

  private readonly activeJobs = new Set<string>();
  private readonly inFlightPromises = new Map<string, Promise<void>>();
  private isRunning = false;
  private isStopping = false;
  private pollTimer?: NodeJS.Timeout;

  constructor(
    config?: Partial<PublishingWorkerConfig>,
    deps?: SocialPublishingWorkerDependencies
  ) {
    this.config = createDefaultWorkerConfig(config);
    this.logger = deps?.logger || new DefaultConsoleLogger(this.config.workerId);
    this.adapterRegistry = deps?.adapterRegistry || createDefaultAdapterRegistry();
    this.assetService =
      deps?.assetService ||
      new PublishingAssetService({
        signedUrlExpiresInSeconds: this.config.signedUrlExpiresInSeconds,
        logger: this.logger,
      });
    this.leaseManager =
      deps?.leaseManager ||
      new PublishingLeaseManager({
        leaseDurationSeconds: this.config.leaseDurationSeconds,
        heartbeatIntervalMs: this.config.heartbeatIntervalMs,
        leaseRenewalIntervalMs: this.config.leaseRenewalIntervalMs,
        logger: this.logger,
      });

    if (this.config.recoveryEnabled) {
      this.recoveryRunner =
        deps?.recoveryRunner ||
        new PublishingRecoveryRunner({
          intervalMs: this.config.recoveryIntervalMs,
          staleThresholdMs: this.config.staleThresholdMs,
          logger: this.logger,
        });
    }
  }

  /**
   * Starts worker background processing and recovery loops.
   */
  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    this.isStopping = false;

    this.logger.info("Starting SocialPublishingWorker", {
      workerId: this.config.workerId,
      maxConcurrentJobs: this.config.maxConcurrentJobs,
      pollIntervalMs: this.config.pollIntervalMs,
      leaseDurationSeconds: this.config.leaseDurationSeconds,
    });

    if (this.recoveryRunner) {
      this.recoveryRunner.start();
    }

    this.scheduleNextPoll(0);
  }

  /**
   * Initiates graceful shutdown.
   * Stops polling, finishes or waits for in-flight jobs up to `shutdownGracePeriodMs`,
   * and cleanly shuts down background runners.
   * Invariant: Never prematurely releases activeLockKeys or cancels uncompleted jobs on shutdown!
   */
  public async stop(): Promise<void> {
    if (!this.isRunning || this.isStopping) return;
    this.isStopping = true;

    this.logger.info("Initiating graceful shutdown for SocialPublishingWorker", {
      workerId: this.config.workerId,
      activeJobsCount: this.activeJobs.size,
      gracePeriodMs: this.config.shutdownGracePeriodMs,
    });

    // 1. Cancel next poll timer
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = undefined;
    }

    // 2. Stop recovery runner
    if (this.recoveryRunner) {
      this.recoveryRunner.stop();
    }

    // 3. Wait for in-flight jobs to complete within the grace period
    if (this.inFlightPromises.size > 0) {
      const waitPromise = Promise.all(Array.from(this.inFlightPromises.values()));
      const timeoutPromise = new Promise<void>((resolve) =>
        setTimeout(resolve, this.config.shutdownGracePeriodMs)
      );

      await Promise.race([waitPromise, timeoutPromise]);

      if (this.inFlightPromises.size > 0) {
        this.logger.warn("Grace period expired before in-flight jobs finished", {
          remainingJobs: Array.from(this.activeJobs),
        });
      }
    }

    // 4. Stop all lease renewals without marking jobs failed
    this.leaseManager.stopAll();

    this.isRunning = false;
    this.logger.info("SocialPublishingWorker stopped successfully", {
      workerId: this.config.workerId,
    });
  }

  /**
   * Atomically polls for a single pending job and executes it if claimed.
   * Returns true if a job was found and claimed, false if queue was empty or worker at capacity.
   */
  public async pollOnce(): Promise<boolean> {
    if (this.isStopping) return false;
    if (this.activeJobs.size >= this.config.maxConcurrentJobs) {
      return false; // Worker at max capacity
    }

    try {
      const claimed = await claimPendingPublishJob(this.config.workerId, {
        leaseDurationSeconds: this.config.leaseDurationSeconds,
      });

      if (!claimed) {
        return false;
      }

      const { job, attempt } = claimed;
      this.activeJobs.add(job.id);

      this.logger.info("Claimed pending publish job", {
        jobId: job.id,
        attemptNumber: attempt.attemptNumber,
        platform: job.historicalPlatform,
        workerId: this.config.workerId,
      });

      // Track promise for graceful shutdown
      const jobPromise = this.executeJob(job, attempt).finally(() => {
        this.activeJobs.delete(job.id);
        this.inFlightPromises.delete(job.id);
      });

      this.inFlightPromises.set(job.id, jobPromise);
      return true;
    } catch (err) {
      this.logger.error("Error during publish job claim poll", {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /**
   * Internal polling loop with configurable interval and empty-queue backoff.
   */
  private scheduleNextPoll(delayMs: number): void {
    if (!this.isRunning || this.isStopping) return;

    this.pollTimer = setTimeout(async () => {
      if (!this.isRunning || this.isStopping) return;

      const foundWork = await this.pollOnce();
      const nextDelay = foundWork
        ? this.config.pollIntervalMs
        : this.config.emptyQueueBackoffMs;

      this.scheduleNextPoll(nextDelay);
    }, delayMs);

    this.pollTimer.unref?.();
  }

  /**
   * Executes the full publishing lifecycle for a claimed job and attempt.
   */
  public async executeJob(
    job: SocialPublishJob,
    attempt: SocialPublishAttempt
  ): Promise<void> {
    let dispatchMarked = false;

    // 1. Start lease manager
    const { signal, getVersion } = this.leaseManager.startLease(
      job,
      this.config.workerId,
      {
        leaseDurationSeconds: this.config.leaseDurationSeconds,
        heartbeatIntervalMs: this.config.heartbeatIntervalMs,
        renewalIntervalMs: this.config.leaseRenewalIntervalMs,
      }
    );

    try {
      if (signal.aborted) {
        throw new Error("Execution aborted before start");
      }

      if (!job.socialAccountId) {
        throw new Error(
          `Publish job "${job.id}" has no associated socialAccountId.`
        );
      }

      // 2. Fetch social media account
      const account = await prisma.socialMediaAccount.findUnique({
        where: { id: job.socialAccountId },
      });

      if (!account) {
        throw new Error(
          `Connected social media account "${job.socialAccountId}" not found.`
        );
      }

      if (account.status !== "CONNECTED") {
        throw new Error(
          `Social account "${account.platformAccountName || account.id}" is not CONNECTED (status: ${account.status}).`
        );
      }

      if (!account.encryptedAccessToken) {
        throw new Error(
          `Social account "${account.platformAccountName || account.id}" has no access token.`
        );
      }

      // 3. Decrypt platform access token
      const decryptedAccessToken = decryptToken(account.encryptedAccessToken);

      // 4. Update progress: Asset preparation
      await updatePublishJobProgress(
        job.id,
        this.config.workerId,
        10,
        "PREPARING_ASSET",
        getVersion()
      );

      // 5. Prepare video asset
      const asset = await this.assetService.prepareAsset(job);

      if (signal.aborted) {
        throw new Error("Execution aborted during asset preparation");
      }

      // 6. Resolve adapter from registry (Enforces Phase 3B boundary)
      await updatePublishJobProgress(
        job.id,
        this.config.workerId,
        25,
        "RESOLVING_ADAPTER",
        getVersion()
      );

      const adapter = this.adapterRegistry.get(account.platform);

      // Optional adapter account validation
      if (adapter.validateAccount) {
        await adapter.validateAccount(account);
      }

      // 7. Assemble PublishContext
      const context: PublishContext = {
        job,
        attempt,
        account,
        decryptedAccessToken,
        asset,
        signal,
        updateProgress: async (progress: number, stage?: string) => {
          if (signal.aborted) throw new Error("Job aborted");
          await updatePublishJobProgress(
            job.id,
            this.config.workerId,
            progress,
            stage,
            getVersion()
          );
        },
        recordDispatch: async (operation: string) => {
          if (signal.aborted) throw new Error("Job aborted");
          await recordPublishAttemptDispatch({
            jobId: job.id,
            attemptNumber: attempt.attemptNumber,
            workerId: this.config.workerId,
            dispatchOperation: operation,
          });
          dispatchMarked = true;
        },
        recordSession: async (platformExternalId, sessionData) => {
          if (signal.aborted) throw new Error("Job aborted");
          await recordPublishAttemptSession({
            jobId: job.id,
            attemptNumber: attempt.attemptNumber,
            workerId: this.config.workerId,
            platformExternalId,
            sessionData,
          });
        },
      };

      // 8. Execute adapter publish
      const result = await adapter.publish(context);

      if (signal.aborted) {
        throw new Error("Execution aborted after publish dispatch");
      }

      // 9. Successful completion: transition job to PUBLISHED
      await transitionJobToPublished({
        jobId: job.id,
        workerId: this.config.workerId,
        expectedLeaseVersion: getVersion(),
        expectedAttemptNumber: attempt.attemptNumber,
        verificationType: "API_VERIFIED",
        platformPostId: result.platformPostId,
        publishedUrl: result.publishedUrl,
      });

      this.logger.info("Job successfully published", {
        jobId: job.id,
        attemptNumber: attempt.attemptNumber,
        platformPostId: result.platformPostId,
        publishedUrl: result.publishedUrl,
      });
    } catch (error) {
      await this.handleExecutionError(
        job,
        attempt,
        error,
        dispatchMarked
      );
    } finally {
      // 10. Clean up lease tracking
      this.leaseManager.stopLease(job.id);
    }
  }

  /**
   * Robust error handler adhering to the Phase 2 v6.0 architecture rules:
   * - OptimisticLeaseLostError: Worker halts immediately without modifying database.
   * - AmbiguousPublishError or network timeout after dispatch: Moves to UNKNOWN_OUTCOME, retains lock.
   * - AdapterNotRegisteredError or non-retryable error: Marks attempt FAILED, releases lock.
   * - PublishRetryableError: Marks attempt FAILED, re-queues job to PENDING (retains lock).
   */
  private async handleExecutionError(
    job: SocialPublishJob,
    attempt: SocialPublishAttempt,
    error: unknown,
    dispatchMarked: boolean
  ): Promise<void> {
    // 1. If lease was lost to another worker or recovered by admin, do not touch DB
    if (error instanceof OptimisticLeaseLostError) {
      this.logger.warn("Job processing halted: optimistic lease lost", {
        jobId: job.id,
        attemptNumber: attempt.attemptNumber,
        workerId: this.config.workerId,
        error: error.message,
      });
      return;
    }

    const errorMessage = error instanceof Error ? error.message : String(error);

    // 2. Ambiguous outcomes
    if (error instanceof AmbiguousPublishError) {
      this.logger.warn("Publishing attempt resulted in ambiguous outcome", {
        jobId: job.id,
        attemptNumber: attempt.attemptNumber,
        reason: error.reason,
      });
      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: attempt.attemptNumber,
        workerId: this.config.workerId,
        reason: error.reason,
        errorDetails: error.details,
      });
      return;
    }

    // If dispatch intent was recorded and the process experienced a network abort/timeout,
    // we cannot be certain the external platform didn't publish -> UNKNOWN_OUTCOME
    if (
      dispatchMarked &&
      (errorMessage.toLowerCase().includes("timeout") ||
        errorMessage.toLowerCase().includes("econnreset") ||
        errorMessage.toLowerCase().includes("aborted"))
    ) {
      this.logger.warn(
        "Network timeout/abort occurred after dispatch intent recorded. Moving to UNKNOWN_OUTCOME.",
        {
          jobId: job.id,
          attemptNumber: attempt.attemptNumber,
          error: errorMessage,
        }
      );
      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: attempt.attemptNumber,
        workerId: this.config.workerId,
        reason: `Network timeout or abort after dispatch intent marker was recorded: ${errorMessage}`,
        errorDetails: errorMessage,
      });
      return;
    }

    // 3. AdapterNotRegisteredError -> Non-retryable failure
    if (error instanceof AdapterNotRegisteredError) {
      this.logger.info("Failing attempt: adapter not registered (Phase 3B boundary)", {
        jobId: job.id,
        platform: error.platform,
        error: error.message,
      });
      await failPublishAttempt({
        jobId: job.id,
        attemptNumber: attempt.attemptNumber,
        workerId: this.config.workerId,
        errorMessage: error.message,
        isRetryable: false,
      });
      return;
    }

    // 4. Retryable error handling
    const isRetryable = error instanceof PublishRetryableError;
    this.logger.error("Job execution failed", {
      jobId: job.id,
      attemptNumber: attempt.attemptNumber,
      isRetryable,
      error: errorMessage,
    });

    await failPublishAttempt({
      jobId: job.id,
      attemptNumber: attempt.attemptNumber,
      workerId: this.config.workerId,
      errorMessage,
      errorDetails: errorMessage,
      isRetryable,
    });
  }

  /**
   * Diagnostic inspection
   */
  public get activeJobsCount(): number {
    return this.activeJobs.size;
  }

  public get running(): boolean {
    return this.isRunning;
  }
}
