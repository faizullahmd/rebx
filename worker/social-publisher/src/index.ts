import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SocialPublishingWorker,
  type PublishingWorkerConfig,
} from "@/lib/publishing-worker";

/**
 * Loads optional local `.env.local` and `.env` files for the standalone worker
 * without importing Next.js and without overriding variables already present in `process.env`.
 */
function loadOptionalRepoEnvFiles(): void {
  const loadEnvFile = (process as NodeJS.Process & { loadEnvFile?: (p?: string) => void }).loadEnvFile;
  if (typeof loadEnvFile !== "function") return;

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), ".env.local"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(currentDir, "../../../.env.local"),
    path.resolve(currentDir, "../../../.env"),
  ];

  for (const filePath of Array.from(new Set(candidates))) {
    if (fs.existsSync(filePath)) {
      try {
        loadEnvFile(filePath);
      } catch {
        // Ignore malformed optional env file errors
      }
    }
  }
}

/**
 * REBX Social Publishing Background Worker Runner
 *
 * Runs as an independent long-running daemon process (Droplet, container, or VM)
 * to claim, execute, and monitor automated video publishing jobs.
 */
async function main() {
  loadOptionalRepoEnvFiles();

  const workerId =
    process.env.PUBLISH_WORKER_ID ||
    `rebx-pub-worker-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;

  const config: Partial<PublishingWorkerConfig> = {
    workerId,
    pollIntervalMs: parseInt(process.env.PUBLISH_POLL_INTERVAL_MS || "5000", 10),
    emptyQueueBackoffMs: parseInt(process.env.PUBLISH_BACKOFF_MS || "5000", 10),
    leaseDurationSeconds: parseInt(process.env.PUBLISH_LEASE_DURATION_SEC || "300", 10),
    heartbeatIntervalMs: parseInt(process.env.PUBLISH_HEARTBEAT_INTERVAL_MS || "15000", 10),
    leaseRenewalIntervalMs: parseInt(process.env.PUBLISH_RENEWAL_INTERVAL_MS || "60000", 10),
    maxConcurrentJobs: parseInt(process.env.PUBLISH_MAX_CONCURRENT || "1", 10),
    shutdownGracePeriodMs: parseInt(process.env.PUBLISH_GRACE_PERIOD_MS || "15000", 10),
    signedUrlExpiresInSeconds: parseInt(process.env.PUBLISH_SIGNED_URL_EXPIRY_SEC || "900", 10),
    recoveryIntervalMs: parseInt(process.env.PUBLISH_RECOVERY_INTERVAL_MS || "60000", 10),
    recoveryEnabled: process.env.PUBLISH_RECOVERY_ENABLED !== "false",
  };

  const worker = new SocialPublishingWorker(config);

  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      service: "rebx-social-publisher",
      workerId,
      message: "Initializing REBX Social Publishing Worker (Phase 3B)",
      config: {
        maxConcurrent: config.maxConcurrentJobs,
        pollIntervalMs: config.pollIntervalMs,
        leaseDurationSec: config.leaseDurationSeconds,
        recoveryEnabled: config.recoveryEnabled,
      },
    })
  );

  let shuttingDown = false;
  const handleShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        service: "rebx-social-publisher",
        workerId,
        message: `Received ${signal} shutdown signal. Awaiting in-flight jobs...`,
      })
    );

    worker
      .stop()
      .then(() => {
        console.log(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            level: "info",
            service: "rebx-social-publisher",
            workerId,
            message: "Social publishing worker cleanly stopped.",
          })
        );
        process.exit(0);
      })
      .catch((err: unknown) => {
        console.error(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            level: "error",
            service: "rebx-social-publisher",
            workerId,
            message: "Error during worker shutdown",
            error: err instanceof Error ? err.message : String(err),
          })
        );
        process.exit(1);
      });
  };

  process.on("SIGINT", () => handleShutdown("SIGINT"));
  process.on("SIGTERM", () => handleShutdown("SIGTERM"));

  await worker.start();

  // Keep daemon process alive indefinitely to continuously poll for new jobs until SIGINT/SIGTERM.
  // A never-resolving promise does NOT hold the event loop open, and the worker's poll and
  // recovery timers are unref()'d, so without a referenced handle the process exits right after
  // startup (code 0). This timer is intentionally ref'd; shutdown ends the process via process.exit().
  setInterval(() => {}, 60 * 60 * 1000);
  await new Promise<void>(() => {});
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      service: "rebx-social-publisher",
      message: "Social publishing worker crashed during startup",
      error: err instanceof Error ? err.message : String(err),
    })
  );
  process.exit(1);
});
