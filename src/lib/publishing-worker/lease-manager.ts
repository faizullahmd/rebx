import "server-only";

import {
  renewPublishJobLease,
  heartbeatPublishJob,
  OptimisticLeaseLostError,
} from "@/lib/data/social-publishing";
import type { SocialPublishJob, WorkerLogger } from "./types";

interface ActiveLeaseState {
  jobId: string;
  workerId: string;
  leaseVersion: number;
  abortController: AbortController;
  heartbeatTimer?: NodeJS.Timeout;
  renewalTimer?: NodeJS.Timeout;
  stopped: boolean;
}

export interface PublishingLeaseManagerOptions {
  leaseDurationSeconds?: number;
  heartbeatIntervalMs?: number;
  leaseRenewalIntervalMs?: number;
  logger?: WorkerLogger;
}

/**
 * Manages active job lease renewal and heartbeats for worker publishing jobs.
 *
 * Security & Invariant Rules:
 * - Periodically renews worker lease with `renewPublishJobLease` before expiry.
 * - Periodically pings `heartbeatPublishJob` to maintain active worker presence.
 * - Tracks `leaseVersion` monotonically across renewals.
 * - If `OptimisticLeaseLostError` is caught (due to manual admin override, recovery,
 *   or lease timeout), immediately fires `AbortController.abort()` to halt in-flight
 *   worker execution and prevent dual-publishing races.
 */
export class PublishingLeaseManager {
  private readonly activeLeases = new Map<string, ActiveLeaseState>();
  private readonly defaultLeaseDurationSeconds: number;
  private readonly defaultHeartbeatIntervalMs: number;
  private readonly defaultRenewalIntervalMs: number;
  private readonly logger?: WorkerLogger;

  constructor(options?: PublishingLeaseManagerOptions) {
    this.defaultLeaseDurationSeconds = options?.leaseDurationSeconds ?? 300;
    this.defaultHeartbeatIntervalMs = options?.heartbeatIntervalMs ?? 15000;
    this.defaultRenewalIntervalMs = options?.leaseRenewalIntervalMs ?? 60000;
    this.logger = options?.logger;
  }

  /**
   * Starts lease tracking for a claimed job.
   * Returns an AbortSignal that triggers if the lease is lost or cancelled.
   */
  public startLease(
    job: SocialPublishJob,
    workerId: string,
    overrides?: {
      leaseDurationSeconds?: number;
      heartbeatIntervalMs?: number;
      renewalIntervalMs?: number;
    }
  ): {
    signal: AbortSignal;
    getVersion: () => number;
    abort: (reason?: string) => void;
  } {
    // If a lease was already tracking this job, clean it up first
    if (this.activeLeases.has(job.id)) {
      this.stopLease(job.id);
    }

    const abortController = new AbortController();
    const leaseDurationSeconds =
      overrides?.leaseDurationSeconds ?? this.defaultLeaseDurationSeconds;
    const heartbeatIntervalMs =
      overrides?.heartbeatIntervalMs ?? this.defaultHeartbeatIntervalMs;
    const renewalIntervalMs =
      overrides?.renewalIntervalMs ?? this.defaultRenewalIntervalMs;

    const state: ActiveLeaseState = {
      jobId: job.id,
      workerId,
      leaseVersion: job.leaseVersion,
      abortController,
      stopped: false,
    };

    // 1. Heartbeat interval
    state.heartbeatTimer = setInterval(async () => {
      if (state.stopped) return;
      try {
        await heartbeatPublishJob(state.jobId, state.workerId, state.leaseVersion);
      } catch (err) {
        if (err instanceof OptimisticLeaseLostError) {
          this.logger?.warn("Heartbeat failed: lease lost to another worker or recovered", {
            jobId: state.jobId,
            workerId: state.workerId,
            expectedVersion: state.leaseVersion,
            error: err.message,
          });
          this.triggerAbort(state, err);
        } else {
          this.logger?.warn("Transient heartbeat error", {
            jobId: state.jobId,
            workerId: state.workerId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }, heartbeatIntervalMs);

    // 2. Renewal interval
    state.renewalTimer = setInterval(async () => {
      if (state.stopped) return;
      try {
        const renewed = await renewPublishJobLease(
          state.jobId,
          state.workerId,
          state.leaseVersion,
          leaseDurationSeconds
        );
        state.leaseVersion = renewed.leaseVersion;
        this.logger?.debug("Publishing lease successfully renewed", {
          jobId: state.jobId,
          workerId: state.workerId,
          newLeaseVersion: state.leaseVersion,
          expiresAt: renewed.leaseExpiresAt?.toISOString(),
        });
      } catch (err) {
        if (err instanceof OptimisticLeaseLostError) {
          this.logger?.warn("Lease renewal failed: lease lost or expired", {
            jobId: state.jobId,
            workerId: state.workerId,
            expectedVersion: state.leaseVersion,
            error: err.message,
          });
          this.triggerAbort(state, err);
        } else {
          this.logger?.warn("Transient lease renewal error", {
            jobId: state.jobId,
            workerId: state.workerId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }, renewalIntervalMs);

    // Prevent timers from holding Node process open if unref is supported
    state.heartbeatTimer.unref?.();
    state.renewalTimer.unref?.();

    this.activeLeases.set(job.id, state);

    return {
      signal: abortController.signal,
      getVersion: () => state.leaseVersion,
      abort: (reason?: string) => this.triggerAbort(state, new Error(reason || "Lease aborted")),
    };
  }

  /**
   * Stops lease management for a completed or aborted job without triggering an abort signal.
   */
  public stopLease(jobId: string): void {
    const state = this.activeLeases.get(jobId);
    if (!state) return;

    state.stopped = true;
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
    if (state.renewalTimer) clearInterval(state.renewalTimer);
    this.activeLeases.delete(jobId);
  }

  /**
   * Aborts lease signal and stops timers.
   */
  public abortLease(jobId: string, reason?: string): void {
    const state = this.activeLeases.get(jobId);
    if (!state) return;
    this.triggerAbort(state, new Error(reason || "Lease explicitly aborted"));
  }

  /**
   * Checks if a job has an active lease being managed.
   */
  public hasActiveLease(jobId: string): boolean {
    return this.activeLeases.has(jobId);
  }

  /**
   * Returns current tracked lease version for a job.
   */
  public getLeaseVersion(jobId: string): number | undefined {
    return this.activeLeases.get(jobId)?.leaseVersion;
  }

  /**
   * Stops all active leases (e.g. during worker shutdown).
   */
  public stopAll(): void {
    for (const [jobId] of this.activeLeases) {
      this.stopLease(jobId);
    }
  }

  /**
   * Internal helper to abort controller and stop timers on lease loss.
   */
  private triggerAbort(state: ActiveLeaseState, reason: unknown): void {
    if (state.stopped) return;
    state.stopped = true;
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
    if (state.renewalTimer) clearInterval(state.renewalTimer);
    this.activeLeases.delete(state.jobId);

    if (!state.abortController.signal.aborted) {
      state.abortController.abort(reason);
    }
  }
}
