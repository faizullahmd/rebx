import "server-only";

import { recoverStalePublishJobs } from "@/lib/data/social-publishing";
import type { WorkerLogger } from "./types";

export interface RecoveryRunnerOptions {
  intervalMs?: number;
  staleThresholdMs?: number;
  logger?: WorkerLogger;
}

/**
 * Background runner that periodically checks for and recovers stale publishing jobs.
 *
 * Rules:
 * - Differentiates jobs with Stage A dispatch markers (moved to UNKNOWN_OUTCOME)
 *   from jobs without dispatch markers (safely reset to PENDING for automatic retry).
 * - Jobs that exceed maxRetries transition to terminal FAILED and release the activeLockKey.
 * - Runs safely on a schedule without crashing the worker process on transient db errors.
 */
export class PublishingRecoveryRunner {
  private readonly intervalMs: number;
  private readonly staleThresholdMs?: number;
  private readonly logger?: WorkerLogger;
  private timer?: NodeJS.Timeout;
  private isRunning = false;

  constructor(options?: RecoveryRunnerOptions) {
    this.intervalMs = options?.intervalMs ?? 60000;
    this.staleThresholdMs = options?.staleThresholdMs;
    this.logger = options?.logger;
  }

  /**
   * Starts the periodic recovery loop.
   */
  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    this.timer = setInterval(async () => {
      if (!this.isRunning) return;
      await this.runOnce();
    }, this.intervalMs);

    this.timer.unref?.();
    this.logger?.info("Publishing stale-worker recovery runner started", {
      intervalMs: this.intervalMs,
    });
  }

  /**
   * Executes a single recovery scan.
   */
  public async runOnce(): Promise<{ recovered: number; movedToUnknown: number }> {
    try {
      const result = await recoverStalePublishJobs({
        staleThresholdMs: this.staleThresholdMs,
      });

      if (result.recovered > 0 || result.movedToUnknown > 0) {
        this.logger?.info("Stale publishing jobs recovery completed", {
          recovered: result.recovered,
          movedToUnknown: result.movedToUnknown,
        });
      }

      return result;
    } catch (err) {
      this.logger?.warn("Error during stale publishing jobs recovery pass", {
        error: err instanceof Error ? err.message : String(err),
      });
      return { recovered: 0, movedToUnknown: 0 };
    }
  }

  /**
   * Stops the recovery runner.
   */
  public stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.logger?.info("Publishing stale-worker recovery runner stopped");
  }

  /**
   * Status check.
   */
  public get running(): boolean {
    return this.isRunning;
  }
}
