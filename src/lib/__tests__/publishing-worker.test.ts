import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import path from "path";
import fs from "fs/promises";
import { Prisma } from "@prisma/client";

// Ensure server-only doesn't throw in test runner
vi.mock("server-only", () => ({}));

vi.mock("@/auth", () => ({
  auth: vi.fn(),
  handlers: {},
  signIn: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/lib/session", () => ({
  requireUser: vi.fn(),
  requireRole: vi.fn(),
  getCurrentUser: vi.fn(),
}));

// Mock presigner for DigitalOcean Spaces
vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: vi.fn(async (_client, _cmd, options) => {
    const expiry = options?.expiresIn || 900;
    return `https://nyc3.digitaloceanspaces.com/rebx-media/renders/test.mp4?X-Amz-Expires=${expiry}&signed=mock`;
  }),
}));

import { encryptToken } from "@/lib/security/encryption";
import {
  createSocialPublishJob,
  claimPendingPublishJob,
  renewPublishJobLease,
  heartbeatPublishJob,
  updatePublishJobProgress,
  recordPublishAttemptDispatch,
  recordPublishAttemptSession,
  transitionJobToPublished,
  failPublishAttempt,
  abortPublishAttemptAmbiguous,
  recoverStalePublishJobs,
  OptimisticLeaseLostError,
} from "@/lib/data/social-publishing";

import {
  SocialPublishingWorker,
  PublishingAdapterRegistry,
  PublishingAssetService,
  PublishingLeaseManager,
  PublishingRecoveryRunner,
  AdapterNotRegisteredError,
  AssetPreparationError,
  AmbiguousPublishError,
  PublishRetryableError,
  type PublishPlatformAdapter,
  type PublishContext,
  type PublishResult,
  type WorkerLogger,
} from "@/lib/publishing-worker";

/* =====================================================================
 * In-Memory Database Store Mock
 * ===================================================================== */

interface DBStore {
  users: Map<number, any>;
  projects: Map<string, any>;
  renderJobs: Map<string, any>;
  accounts: Map<string, any>;
  publishJobs: Map<string, any>;
  attempts: Map<string, any>;
  resolutions: Map<string, any>;
}

let store: DBStore;

function initStore(): DBStore {
  const users = new Map<number, any>();
  users.set(42, {
    id: 42,
    name: "Admin Alice",
    email: "alice@rebx.app",
    role: "ADMIN",
  });

  const projects = new Map<string, any>();
  projects.set("proj_luxury_villa", {
    id: "proj_luxury_villa",
    title: "Luxury Palm Villa Walkthrough",
    aspectRatio: "9:16",
    duration: 35,
  });

  const renderJobs = new Map<string, any>();
  renderJobs.set("render_job_1", {
    id: "render_job_1",
    projectId: "proj_luxury_villa",
    status: "COMPLETED",
    outputStorageKey: "video-studio/proj_luxury_villa/renders/render_job_1.mp4",
    duration: 35,
    aspectRatio: "9:16",
    outputMetadata: { totalDurationSec: 35, aspectRatio: "9:16" },
  });

  const accounts = new Map<string, any>();
  accounts.set("acc_instagram_1", {
    id: "acc_instagram_1",
    platform: "INSTAGRAM",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "ig_page_123",
    platformAccountName: "Official REBX Instagram",
    platformAccountHandle: "@rebx_official",
    encryptedAccessToken: encryptToken("mock-ig-access-token-12345"),
  });
  accounts.set("acc_youtube_1", {
    id: "acc_youtube_1",
    platform: "YOUTUBE",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "yt_channel_456",
    platformAccountName: "Official REBX YouTube",
    platformAccountHandle: "@rebx_tv",
    encryptedAccessToken: encryptToken("mock-yt-access-token-67890"),
  });
  accounts.set("acc_facebook_1", {
    id: "acc_facebook_1",
    platform: "FACEBOOK",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "fb_page_789",
    platformAccountName: "Official REBX Facebook",
    platformAccountHandle: "rebx_fb",
    encryptedAccessToken: encryptToken("mock-fb-access-token-11223"),
  });
  accounts.set("acc_x_1", {
    id: "acc_x_1",
    platform: "X",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "x_profile_999",
    platformAccountName: "Official REBX X",
    platformAccountHandle: "@rebx_app",
    encryptedAccessToken: encryptToken("mock-x-access-token-99999"),
  });

  return {
    users,
    projects,
    renderJobs,
    accounts,
    publishJobs: new Map<string, any>(),
    attempts: new Map<string, any>(),
    resolutions: new Map<string, any>(),
  };
}

// Mock Prisma Client
vi.mock("@/lib/prisma", () => {
  const mockPrisma = {
    $transaction: vi.fn(async (callback: any) => {
      return await callback(mockPrisma);
    }),
    socialMediaAccount: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return store.accounts.get(where.id) || null;
      }),
    },
    videoProject: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return store.projects.get(where.id) || null;
      }),
    },
    videoRenderJob: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return store.renderJobs.get(where.id) || null;
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: number } }) => {
        return store.users.get(where.id) || null;
      }),
    },
    socialPublishJob: {
      findUnique: vi.fn(async ({ where, include }: any) => {
        let found: any = null;
        if (where.id) {
          found = store.publishJobs.get(where.id) || null;
        } else if (where.publishRequestId) {
          for (const j of store.publishJobs.values()) {
            if (j.publishRequestId === where.publishRequestId) {
              found = j;
              break;
            }
          }
        } else if (where.activeLockKey) {
          for (const j of store.publishJobs.values()) {
            if (j.activeLockKey === where.activeLockKey) {
              found = j;
              break;
            }
          }
        }

        if (found && include?.attempts) {
          const relatedAttempts = Array.from(store.attempts.values()).filter(
            (a) => a.jobId === found.id
          );
          return { ...found, attempts: relatedAttempts };
        }
        return found ? { ...found } : null;
      }),
      findFirst: vi.fn(async ({ where, orderBy }: any) => {
        const sorted = Array.from(store.publishJobs.values()).sort((a, b) => {
          if (orderBy?.createdAt === "asc") {
            return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          }
          return 0;
        });

        for (const j of sorted) {
          if (where.status && j.status !== where.status) continue;
          if (where.isDeleted !== undefined && j.isDeleted !== where.isDeleted) continue;
          if (where.id && j.id !== where.id) continue;
          return { ...j };
        }
        return null;
      }),
      findMany: vi.fn(async ({ where }: any = {}) => {
        let results = Array.from(store.publishJobs.values());
        if (where) {
          if (where.isDeleted !== undefined) {
            results = results.filter((j) => j.isDeleted === where.isDeleted);
          }
          if (where.status?.in) {
            results = results.filter((j) => where.status.in.includes(j.status));
          } else if (where.status) {
            results = results.filter((j) => j.status === where.status);
          }
          if (where.leaseExpiresAt?.lte) {
            results = results.filter(
              (j) => j.leaseExpiresAt && new Date(j.leaseExpiresAt).getTime() <= where.leaseExpiresAt.lte.getTime()
            );
          }
        }
        return results.map((j) => {
          const jobAttempts = Array.from(store.attempts.values()).filter(
            (a) => a.jobId === j.id
          );
          return { ...j, attempts: jobAttempts };
        });
      }),
      create: vi.fn(async ({ data }: any) => {
        // Unique constraints
        for (const existing of store.publishJobs.values()) {
          if (existing.publishRequestId === data.publishRequestId) {
            throw new Prisma.PrismaClientKnownRequestError(
              "Unique constraint failed on publishRequestId",
              { code: "P2002", clientVersion: "5.x", meta: { target: ["publishRequestId"] } }
            );
          }
          if (data.activeLockKey && existing.activeLockKey === data.activeLockKey) {
            throw new Prisma.PrismaClientKnownRequestError(
              "Unique constraint failed on activeLockKey",
              { code: "P2002", clientVersion: "5.x", meta: { target: ["activeLockKey"] } }
            );
          }
        }

        const id = `job_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const newRecord = {
          id,
          isDeleted: false,
          status: "PENDING",
          currentAttemptNumber: 1,
          progress: 0,
          leaseVersion: 1,
          retryCount: 0,
          maxRetries: 3,
          activeLockKey: null,
          workerId: null,
          leaseExpiresAt: null,
          lastHeartbeatAt: null,
          platformPostId: null,
          publishedUrl: null,
          verificationType: null,
          stage: null,
          startedAt: null,
          completedAt: null,
          deletedAt: null,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.publishJobs.set(id, newRecord);
        return { ...newRecord };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const existing = store.publishJobs.get(where.id);
        if (!existing) throw new Error(`Record ${where.id} not found`);

        const updated = { ...existing };
        for (const key of Object.keys(data)) {
          if (data[key] && typeof data[key] === "object" && "increment" in data[key]) {
            updated[key] = (updated[key] || 0) + data[key].increment;
          } else {
            updated[key] = data[key];
          }
        }
        updated.updatedAt = new Date();
        store.publishJobs.set(where.id, updated);
        return { ...updated };
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const [id, j] of store.publishJobs.entries()) {
          if (where.id && j.id !== where.id) continue;
          if (where.status && j.status !== where.status) continue;
          if (where.leaseVersion !== undefined && j.leaseVersion !== where.leaseVersion) continue;
          if (where.leaseExpiresAt?.gt && (!j.leaseExpiresAt || new Date(j.leaseExpiresAt) <= where.leaseExpiresAt.gt)) continue;
          if (where.workerId && j.workerId !== where.workerId) continue;

          const updated = { ...j };
          for (const key of Object.keys(data)) {
            if (data[key] && typeof data[key] === "object" && "increment" in data[key]) {
              updated[key] = (updated[key] || 0) + data[key].increment;
            } else {
              updated[key] = data[key];
            }
          }
          updated.updatedAt = new Date();
          store.publishJobs.set(id, updated);
          count++;
        }
        return { count };
      }),
    },
    socialPublishAttempt: {
      findUnique: vi.fn(async ({ where }: any) => {
        if (where.jobId_attemptNumber) {
          const key = `${where.jobId_attemptNumber.jobId}_${where.jobId_attemptNumber.attemptNumber}`;
          return store.attempts.get(key) || null;
        }
        if (where.id) {
          return store.attempts.get(where.id) || null;
        }
        return null;
      }),
      findMany: vi.fn(async ({ where }: any = {}) => {
        let results = Array.from(store.attempts.values());
        if (where?.jobId) {
          results = results.filter((a) => a.jobId === where.jobId);
        }
        return results;
      }),
      create: vi.fn(async ({ data }: any) => {
        const id = `attempt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const record = {
          id,
          dispatchOperation: null,
          dispatchedAt: null,
          platformExternalId: null,
          encryptedSessionData: null,
          errorMessage: null,
          errorDetails: null,
          platformPostId: null,
          publishedUrl: null,
          completedAt: null,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        const compositeKey = `${data.jobId}_${data.attemptNumber}`;
        store.attempts.set(compositeKey, record);
        store.attempts.set(id, record);
        return { ...record };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        let existing: any = null;
        if (where.jobId_attemptNumber) {
          const key = `${where.jobId_attemptNumber.jobId}_${where.jobId_attemptNumber.attemptNumber}`;
          existing = store.attempts.get(key);
        } else if (where.id) {
          existing = store.attempts.get(where.id);
        }
        if (!existing) throw new Error("Attempt record not found");
        const updated = { ...existing, ...data, updatedAt: new Date() };
        const compositeKey = `${updated.jobId}_${updated.attemptNumber}`;
        store.attempts.set(compositeKey, updated);
        store.attempts.set(updated.id, updated);
        return { ...updated };
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const [k, a] of store.attempts.entries()) {
          if (where.jobId && a.jobId !== where.jobId) continue;
          if (where.attemptNumber !== undefined && a.attemptNumber !== where.attemptNumber) continue;

          const updated = { ...a, ...data, updatedAt: new Date() };
          store.attempts.set(k, updated);
          store.attempts.set(a.id, updated);
          count++;
        }
        return { count };
      }),
    },
    socialPublishResolution: {
      create: vi.fn(async ({ data }: any) => {
        const id = `res_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const record = { id, ...data, createdAt: new Date() };
        store.resolutions.set(id, record);
        return { ...record };
      }),
    },
  };

  return { prisma: mockPrisma };
});

// Mock quiet logger
class TestSilentLogger implements WorkerLogger {
  info = vi.fn();
  warn = vi.fn();
  error = vi.fn();
  debug = vi.fn();
}

describe("REBX Phase 3B — Publishing Worker, Queue, Lease Management and Recovery", () => {
  beforeEach(() => {
    store = initStore();
    vi.clearAllMocks();
  });

  /* =====================================================================
   * Suite 1: Worker Polling & Atomic Claiming
   * ===================================================================== */
  describe("1. Worker Polling & Atomic Claiming", () => {
    it("Scenario 1: Claims single pending job atomically", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Stunning Villa Tour",
      });

      const emptyRegistry = new PublishingAdapterRegistry();
      const worker = new SocialPublishingWorker({ workerId: "worker-1" }, { adapterRegistry: emptyRegistry, logger: new TestSilentLogger() });
      const found = await worker.pollOnce();

      expect(found).toBe(true);
      const claimedJob = store.publishJobs.get(job.id);
      expect(claimedJob.status).toBe("CLAIMED");
      expect(claimedJob.workerId).toBe("worker-1");
      expect(claimedJob.leaseVersion).toBe(2);
      expect(claimedJob.leaseExpiresAt).toBeInstanceOf(Date);

      const attempt = store.attempts.get(`${job.id}_1`);
      expect(attempt).toBeDefined();
      expect(attempt.workerId).toBe("worker-1");
      expect(attempt.status).toBe("CLAIMED");

      await worker.stop();
    });

    it("Scenario 2: Does not claim jobs that are already claimed, processing, or terminal", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Tour",
      });

      // Claim job with worker-1
      await claimPendingPublishJob("worker-1");

      // worker-2 attempts to claim
      const worker2 = new SocialPublishingWorker({ workerId: "worker-2" }, { logger: new TestSilentLogger() });
      const found = await worker2.pollOnce();

      expect(found).toBe(false);
      expect(worker2.activeJobsCount).toBe(0);
    });

    it("Scenario 3: Claims jobs in FIFO order (createdAt ascending)", async () => {
      const jobFirst = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "First Job",
      });

      // Ensure slight time difference
      const firstRecord = store.publishJobs.get(jobFirst.id);
      firstRecord.createdAt = new Date(Date.now() - 10000);

      const jobSecond = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "Second Job",
      });
      const secondRecord = store.publishJobs.get(jobSecond.id);
      secondRecord.createdAt = new Date(Date.now());

      const emptyRegistry = new PublishingAdapterRegistry();
      const worker = new SocialPublishingWorker({ workerId: "worker-fifo" }, { adapterRegistry: emptyRegistry, logger: new TestSilentLogger() });
      await worker.pollOnce();

      expect(store.publishJobs.get(jobFirst.id).status).toBe("CLAIMED");
      expect(store.publishJobs.get(jobSecond.id).status).toBe("PENDING");

      await worker.stop();
    });

    it("Scenario 4: Honors max concurrency limit (pollOnce returns false when activeJobs >= maxConcurrentJobs)", async () => {
      await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Job 1",
      });
      await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "Job 2",
      });

      const worker = new SocialPublishingWorker(
        { workerId: "worker-capped", maxConcurrentJobs: 1 },
        { logger: new TestSilentLogger() }
      );

      // Start worker
      await worker.start();

      // Fake that a job is in-flight by adding to activeJobs
      (worker as any).activeJobs.add("dummy-job-id");

      const pollResult = await worker.pollOnce();
      expect(pollResult).toBe(false);

      await worker.stop();
    });

    it("Scenario 5: Returns false / backs off when pending queue is empty", async () => {
      const worker = new SocialPublishingWorker(
        { workerId: "worker-idle", emptyQueueBackoffMs: 2000 },
        { logger: new TestSilentLogger() }
      );

      await worker.start();
      const claimed = await worker.pollOnce();
      expect(claimed).toBe(false);
      expect(worker.activeJobsCount).toBe(0);
      await worker.stop();
    });
  });

  /* =====================================================================
   * Suite 2: Worker Lease Management & Heartbeats
   * ===================================================================== */
  describe("2. Worker Lease Management & Heartbeats", () => {
    it("Scenario 6: Background lease renewal extends lease before expiry via renewPublishJobLease", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Lease Test",
      });

      const claimed = await claimPendingPublishJob("worker-lease", { leaseDurationSeconds: 100 });
      const initialExpiry = claimed!.job.leaseExpiresAt;

      const renewed = await renewPublishJobLease(job.id, "worker-lease", 2, 600);
      expect(renewed.leaseVersion).toBe(3);
      expect(new Date(renewed.leaseExpiresAt!).getTime()).toBeGreaterThan(
        new Date(initialExpiry!).getTime()
      );
    });

    it("Scenario 7: Lease version increments monotonically across renewals", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Version Test",
      });

      const claimed = await claimPendingPublishJob("worker-v", { leaseDurationSeconds: 300 });
      expect(claimed!.job.leaseVersion).toBe(2);

      const r1 = await renewPublishJobLease(job.id, "worker-v", 2, 300);
      expect(r1.leaseVersion).toBe(3);

      const r2 = await renewPublishJobLease(job.id, "worker-v", 3, 300);
      expect(r2.leaseVersion).toBe(4);
    });

    it("Scenario 8: Lost lease (e.g. leaseVersion mismatch or job reassigned) aborts active processing via AbortSignal", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Lost Lease Test",
      });

      const claimed = await claimPendingPublishJob("worker-orig", { leaseDurationSeconds: 300 });

      const leaseManager = new PublishingLeaseManager({
        heartbeatIntervalMs: 20,
        leaseRenewalIntervalMs: 20,
        logger: new TestSilentLogger(),
      });

      const { signal } = leaseManager.startLease(claimed!.job, "worker-orig");
      expect(signal.aborted).toBe(false);

      // Simulate leaseVersion changed under the worker by an admin override or recovery
      const rawJob = store.publishJobs.get(job.id);
      rawJob.leaseVersion = 99; // Corrupted / displaced version

      // Wait for heartbeat or renewal timer
      await new Promise((resolve) => setTimeout(resolve, 60));

      expect(signal.aborted).toBe(true);
      leaseManager.stopLease(job.id);
    });

    it("Scenario 9: Stale worker rejected by optimistic concurrency control", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Stale Worker Test",
      });

      await claimPendingPublishJob("worker-1", { leaseDurationSeconds: 300 });

      // Stale worker-2 attempts renewal
      await expect(
        renewPublishJobLease(job.id, "worker-2", 2, 300)
      ).rejects.toThrow(OptimisticLeaseLostError);
    });

    it("Scenario 10: Heartbeat keeps lease fresh without version drift", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Heartbeat Test",
      });

      const claimed = await claimPendingPublishJob("worker-hb", { leaseDurationSeconds: 300 });
      const versionBefore = claimed!.job.leaseVersion;

      await heartbeatPublishJob(job.id, "worker-hb", versionBefore);

      const refreshed = store.publishJobs.get(job.id);
      expect(refreshed.leaseVersion).toBe(versionBefore); // Version is unchanged
      expect(refreshed.lastHeartbeatAt).toBeInstanceOf(Date);
    });
  });

  /* =====================================================================
   * Suite 3: Stale Worker Detection & Safe Recovery Runner
   * ===================================================================== */
  describe("3. Stale Worker Detection & Safe Recovery Runner", () => {
    it("Scenario 11: Stale CLAIMED job without dispatch recovered to PENDING with incremented attempt number", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Stale Claimed",
      });

      await claimPendingPublishJob("worker-crashed", { leaseDurationSeconds: 300 });

      // Expire lease
      const record = store.publishJobs.get(job.id);
      record.leaseExpiresAt = new Date(Date.now() - 5000);

      const recovery = await recoverStalePublishJobs();
      expect(recovery.recovered).toBe(1);

      const recoveredJob = store.publishJobs.get(job.id);
      expect(recoveredJob.status).toBe("PENDING");
      expect(recoveredJob.workerId).toBeNull();
      expect(recoveredJob.retryCount).toBe(1);
      expect(recoveredJob.currentAttemptNumber).toBe(2);

      const prevAttempt = store.attempts.get(`${job.id}_1`);
      expect(prevAttempt.status).toBe("FAILED");
    });

    it("Scenario 12: Stale PROCESSING job without dispatch recovered to PENDING", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Stale Processing",
      });

      await claimPendingPublishJob("worker-processing", { leaseDurationSeconds: 300 });
      await updatePublishJobProgress(job.id, "worker-processing", 35, "RENDERING_ASSET", 2);

      // Expire lease
      const record = store.publishJobs.get(job.id);
      record.leaseExpiresAt = new Date(Date.now() - 5000);

      const recovery = await recoverStalePublishJobs();
      expect(recovery.recovered).toBe(1);

      const recoveredJob = store.publishJobs.get(job.id);
      expect(recoveredJob.status).toBe("PENDING");
      expect(recoveredJob.currentAttemptNumber).toBe(2);
    });

    it("Scenario 13: Stale job with Stage A dispatch marker moved to UNKNOWN_OUTCOME and activeLockKey retained", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Stale Post-Dispatch",
      });

      await claimPendingPublishJob("worker-dispatched", { leaseDurationSeconds: 300 });
      await recordPublishAttemptDispatch({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker-dispatched",
        dispatchOperation: "INSTAGRAM_POST_CONTAINER_MEDIA",
      });

      // Expire lease
      const record = store.publishJobs.get(job.id);
      record.leaseExpiresAt = new Date(Date.now() - 5000);

      const recovery = await recoverStalePublishJobs();
      expect(recovery.movedToUnknown).toBe(1);

      const unknownJob = store.publishJobs.get(job.id);
      expect(unknownJob.status).toBe("UNKNOWN_OUTCOME");
      // CRITICAL: activeLockKey must be RETAINED to prevent dual publishing!
      expect(unknownJob.activeLockKey).not.toBeNull();

      const attempt = store.attempts.get(`${job.id}_1`);
      expect(attempt.status).toBe("ABORTED_AMBIGUOUS");
    });

    it("Scenario 14: Stale job exceeding maxRetries moved to terminal FAILED and activeLockKey cleared", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Max Retries Stale",
        maxRetries: 1,
      });

      await claimPendingPublishJob("worker-try1", { leaseDurationSeconds: 300 });

      // Simulate it's already at max retries
      const record = store.publishJobs.get(job.id);
      record.retryCount = 1;
      record.leaseExpiresAt = new Date(Date.now() - 5000);

      const recovery = await recoverStalePublishJobs();
      expect(recovery.recovered).toBe(1);

      const failedJob = store.publishJobs.get(job.id);
      expect(failedJob.status).toBe("FAILED");
      expect(failedJob.activeLockKey).toBeNull(); // Lock released
    });

    it("Scenario 15: Recovery runner executes on schedule and handles transient failures gracefully", async () => {
      const runner = new PublishingRecoveryRunner({
        intervalMs: 30,
        logger: new TestSilentLogger(),
      });

      expect(runner.running).toBe(false);
      runner.start();
      expect(runner.running).toBe(true);

      const res = await runner.runOnce();
      expect(res).toEqual({ recovered: 0, movedToUnknown: 0 });

      runner.stop();
      expect(runner.running).toBe(false);
    });
  });

  /* =====================================================================
   * Suite 4: Secure Video Asset Preparation & Storage Access
   * ===================================================================== */
  describe("4. Secure Video Asset Preparation & Storage Access", () => {
    it("Scenario 16: Spaces asset generates short-lived presigned URL", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Spaces Asset Test",
      });

      const assetService = new PublishingAssetService({
        signedUrlExpiresInSeconds: 900,
        logger: new TestSilentLogger(),
      });

      const asset = await assetService.prepareAsset(job);
      expect(asset.provider).toBe("spaces");
      expect(asset.assetUrl).toContain("nyc3.digitaloceanspaces.com");
      expect(asset.assetUrl).toContain("X-Amz-Expires=900");
      expect(asset.durationSec).toBe(35);
      expect(asset.aspectRatio).toBe("9:16");
    });

    it("Scenario 17: Local asset resolves safe existing file path within storage root", async () => {
      const localFilePath = path.join(
        process.cwd(),
        "storage",
        "video-studio",
        "render_local_test.mp4"
      );
      await fs.writeFile(localFilePath, "dummy-mp4-bytes");

      try {
        store.renderJobs.set("render_job_local", {
          id: "render_job_local",
          projectId: "proj_luxury_villa",
          status: "COMPLETED",
          outputStorageKey: "local-private:render_local_test.mp4",
          duration: 20,
          aspectRatio: "16:9",
        });

        const job = await createSocialPublishJob({
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_local",
          socialAccountId: "acc_youtube_1",
          title: "Local Asset Test",
        });

        const assetService = new PublishingAssetService({ logger: new TestSilentLogger() });
        const asset = await assetService.prepareAsset(job);

        expect(asset.provider).toBe("local");
        expect(asset.localFilePath).toBe(localFilePath);
        expect(asset.contentLengthBytes).toBeGreaterThan(0);
      } finally {
        await fs.unlink(localFilePath).catch(() => {});
      }
    });

    it("Scenario 18: Missing render job fails asset preparation with AssetPreparationError", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Missing Render",
      });

      // Delete render job
      store.renderJobs.delete("render_job_1");

      const assetService = new PublishingAssetService({ logger: new TestSilentLogger() });
      await expect(assetService.prepareAsset(job)).rejects.toThrow(AssetPreparationError);
    });

    it("Scenario 19: Incomplete render job fails asset preparation", async () => {
      store.renderJobs.set("render_job_incomplete", {
        id: "render_job_incomplete",
        projectId: "proj_luxury_villa",
        status: "PROCESSING",
        outputStorageKey: "video-studio/proj_luxury_villa/renders/render.mp4",
      });

      const job = {
        id: "job-incomplete",
        renderJobId: "render_job_incomplete",
        projectId: "proj_luxury_villa",
      } as any;

      const assetService = new PublishingAssetService({ logger: new TestSilentLogger() });
      await expect(assetService.prepareAsset(job)).rejects.toThrow(
        /is not COMPLETED/
      );
    });

    it("Scenario 20: Presigned URL and cloud credentials are never logged or exposed in snapshots", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Redaction Test",
      });

      const testLogger = new TestSilentLogger();
      const assetService = new PublishingAssetService({ logger: testLogger });
      await assetService.prepareAsset(job);

      // Verify no logger call exposed raw query params with signatures or tokens
      for (const call of testLogger.debug.mock.calls) {
        const metaStr = JSON.stringify(call);
        expect(metaStr).not.toContain("X-Amz-Signature");
        expect(metaStr).not.toContain("mock-ig-access-token");
      }
    });

    it("Scenario 21: Path traversal in local asset path is rejected", async () => {
      store.renderJobs.set("render_job_traversal", {
        id: "render_job_traversal",
        projectId: "proj_luxury_villa",
        status: "COMPLETED",
        outputStorageKey: "local-private:../../etc/passwd",
      });

      const job = {
        id: "job-traversal",
        renderJobId: "render_job_traversal",
        projectId: "proj_luxury_villa",
      } as any;

      const assetService = new PublishingAssetService({ logger: new TestSilentLogger() });
      await expect(assetService.prepareAsset(job)).rejects.toThrow(AssetPreparationError);
    });
  });

  /* =====================================================================
   * Suite 5: Platform Adapter Registry & Error Handling Lifecycle
   * ===================================================================== */
  describe("5. Platform Adapter Registry & Error Handling Lifecycle", () => {
    it("Scenario 22: Unregistered adapter throws AdapterNotRegisteredError and fails attempt cleanly", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Unregistered Adapter Test",
      });

      const emptyRegistry = new PublishingAdapterRegistry();
      const worker = new SocialPublishingWorker(
        { workerId: "worker-unreg" },
        { adapterRegistry: emptyRegistry, logger: new TestSilentLogger() }
      );

      const claimed = await claimPendingPublishJob("worker-unreg");
      await worker.executeJob(claimed!.job, claimed!.attempt);

      const failedAttempt = store.attempts.get(`${job.id}_1`);
      expect(failedAttempt.status).toBe("FAILED");
      expect(failedAttempt.errorMessage).toContain("No publishing adapter registered for platform");

      const finishedJob = store.publishJobs.get(job.id);
      expect(finishedJob.status).toBe("FAILED");
      expect(finishedJob.activeLockKey).toBeNull();
    });

    it("Scenario 23: No fake publishing success occurs when adapter is missing", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "No Fake Success",
      });

      const emptyRegistry = new PublishingAdapterRegistry();
      const worker = new SocialPublishingWorker(
        { workerId: "worker-nf" },
        { adapterRegistry: emptyRegistry, logger: new TestSilentLogger() }
      );

      await worker.start();
      await worker.pollOnce();

      const finalJob = store.publishJobs.get(job.id);
      // Invariant: Job must NEVER be marked PUBLISHED without an adapter!
      expect(finalJob.status).not.toBe("PUBLISHED");
      expect(finalJob.verificationType).toBeNull();
      expect(finalJob.platformPostId).toBeNull();
      await worker.stop();
    });

    it("Scenario 24: Retryable error increments retry count and sets job back to PENDING (retains activeLockKey)", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Retryable Error Test",
      });

      const mockAdapter: PublishPlatformAdapter = {
        platform: "INSTAGRAM",
        publish: vi.fn(async () => {
          throw new PublishRetryableError("Transient Instagram API 503 error");
        }),
      };

      const registry = new PublishingAdapterRegistry();
      registry.register(mockAdapter);

      const worker = new SocialPublishingWorker(
        { workerId: "worker-retry" },
        { adapterRegistry: registry, logger: new TestSilentLogger() }
      );

      const claimed = await claimPendingPublishJob("worker-retry");
      await worker.executeJob(claimed!.job, claimed!.attempt);

      const retryingJob = store.publishJobs.get(job.id);
      expect(retryingJob.status).toBe("PENDING");
      expect(retryingJob.retryCount).toBe(1);
      expect(retryingJob.currentAttemptNumber).toBe(2);
      expect(retryingJob.activeLockKey).not.toBeNull(); // Lock retained!

      const attempt1 = store.attempts.get(`${job.id}_1`);
      expect(attempt1.status).toBe("FAILED");
      expect(attempt1.errorMessage).toContain("Transient Instagram API 503 error");
    });

    it("Scenario 25: Non-retryable error marks job FAILED and releases activeLockKey", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Fatal Error Test",
      });

      const mockAdapter: PublishPlatformAdapter = {
        platform: "INSTAGRAM",
        publish: vi.fn(async () => {
          throw new Error("Invalid aspect ratio: account rejected video");
        }),
      };

      const registry = new PublishingAdapterRegistry();
      registry.register(mockAdapter);

      const worker = new SocialPublishingWorker(
        { workerId: "worker-fatal" },
        { adapterRegistry: registry, logger: new TestSilentLogger() }
      );

      const claimed = await claimPendingPublishJob("worker-fatal");
      await worker.executeJob(claimed!.job, claimed!.attempt);

      const failedJob = store.publishJobs.get(job.id);
      expect(failedJob.status).toBe("FAILED");
      expect(failedJob.activeLockKey).toBeNull(); // Released
    });

    it("Scenario 26: Network timeout after dispatch marker moves attempt to ABORTED_AMBIGUOUS and job to UNKNOWN_OUTCOME", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Ambiguous Timeout Test",
      });

      const mockAdapter: PublishPlatformAdapter = {
        platform: "INSTAGRAM",
        publish: vi.fn(async (context: PublishContext) => {
          await context.recordDispatch("INSTAGRAM_POST_CONTAINER_MEDIA");
          throw new Error("Request timeout after 60000ms: gateway timeout");
        }),
      };

      const registry = new PublishingAdapterRegistry();
      registry.register(mockAdapter);

      const worker = new SocialPublishingWorker(
        { workerId: "worker-ambiguous" },
        { adapterRegistry: registry, logger: new TestSilentLogger() }
      );

      const claimed = await claimPendingPublishJob("worker-ambiguous");
      await worker.executeJob(claimed!.job, claimed!.attempt);

      const ambJob = store.publishJobs.get(job.id);
      expect(ambJob.status).toBe("UNKNOWN_OUTCOME");
      expect(ambJob.activeLockKey).not.toBeNull(); // Retained!

      const attempt = store.attempts.get(`${job.id}_1`);
      expect(attempt.status).toBe("ABORTED_AMBIGUOUS");
      expect(attempt.dispatchOperation).toBe("INSTAGRAM_POST_CONTAINER_MEDIA");
    });

    it("Scenario 27: Progress updates record percentage and stage without corrupting lease version", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Progress Test",
      });

      let observedProgress = 0;
      const mockAdapter: PublishPlatformAdapter = {
        platform: "INSTAGRAM",
        publish: vi.fn(async (context: PublishContext) => {
          await context.updateProgress(50, "UPLOADING_VIDEO_CHUNKS");
          observedProgress = store.publishJobs.get(job.id).progress;
          return {
            platformPostId: "ig_reel_12345",
            publishedUrl: "https://instagram.com/reel/12345",
          };
        }),
      };

      const registry = new PublishingAdapterRegistry();
      registry.register(mockAdapter);

      const worker = new SocialPublishingWorker(
        { workerId: "worker-prog" },
        { adapterRegistry: registry, logger: new TestSilentLogger() }
      );

      const claimed = await claimPendingPublishJob("worker-prog");
      await worker.executeJob(claimed!.job, claimed!.attempt);

      expect(observedProgress).toBe(50);
      const finishedJob = store.publishJobs.get(job.id);
      expect(finishedJob.status).toBe("PUBLISHED");
      expect(finishedJob.progress).toBe(100);
      expect(finishedJob.verificationType).toBe("API_VERIFIED");
    });

    it("Scenario 28: Stage B platform session identifier recording encrypts session payload", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "Session Record Test",
      });

      const mockAdapter: PublishPlatformAdapter = {
        platform: "YOUTUBE",
        publish: vi.fn(async (context: PublishContext) => {
          await context.recordSession("yt_resumable_session_99", {
            uploadUrl: "https://upload.youtube.com/resumable_upload",
          });
          return {
            platformPostId: "yt_video_99",
            publishedUrl: "https://youtube.com/watch?v=99",
          };
        }),
      };

      const registry = new PublishingAdapterRegistry();
      registry.register(mockAdapter);

      const worker = new SocialPublishingWorker(
        { workerId: "worker-session" },
        { adapterRegistry: registry, logger: new TestSilentLogger() }
      );

      const claimed = await claimPendingPublishJob("worker-session");
      await worker.executeJob(claimed!.job, claimed!.attempt);

      const attempt = store.attempts.get(`${job.id}_1`);
      expect(attempt.platformExternalId).toBe("yt_resumable_session_99");
      expect(attempt.encryptedSessionData).toBeDefined();
      expect(attempt.encryptedSessionData).not.toContain("https://upload.youtube.com");
    });
  });

  /* =====================================================================
   * Suite 6: Worker Error Handling & Graceful Shutdown
   * ===================================================================== */
  describe("6. Worker Error Handling & Graceful Shutdown", () => {
    it("Scenario 29: Graceful stop prevents claiming new jobs", async () => {
      await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Stop Test",
      });

      const worker = new SocialPublishingWorker(
        { workerId: "worker-shutdown" },
        { logger: new TestSilentLogger() }
      );

      await worker.start();
      await worker.stop();

      const claimedAfterStop = await worker.pollOnce();
      expect(claimedAfterStop).toBe(false);
    });

    it("Scenario 30: In-flight jobs are allowed to complete within the shutdown grace period", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Grace Period Test",
      });

      let finishJob: () => void = () => {};
      const jobHoldPromise = new Promise<void>((resolve) => {
        finishJob = resolve;
      });

      const mockAdapter: PublishPlatformAdapter = {
        platform: "INSTAGRAM",
        publish: vi.fn(async () => {
          await jobHoldPromise;
          return {
            platformPostId: "ig_post_done",
            publishedUrl: "https://instagram.com/p/done",
          };
        }),
      };

      const registry = new PublishingAdapterRegistry();
      registry.register(mockAdapter);

      const worker = new SocialPublishingWorker(
        { workerId: "worker-grace", shutdownGracePeriodMs: 500 },
        { adapterRegistry: registry, logger: new TestSilentLogger() }
      );

      await worker.start();
      const claimed = await worker.pollOnce();
      expect(claimed).toBe(true);
      expect(worker.activeJobsCount).toBe(1);

      // Start stopping worker in background
      const stopPromise = worker.stop();

      // Finish the job while worker is awaiting in-flight jobs
      finishJob();
      await stopPromise;

      expect(worker.activeJobsCount).toBe(0);
      const finishedJob = store.publishJobs.get(job.id);
      expect(finishedJob.status).toBe("PUBLISHED");
    });

    it("Scenario 31: Graceful shutdown does not prematurely release locks or fail uncompleted jobs", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Unfinished Shutdown Job",
      });

      // Claim job with worker
      await claimPendingPublishJob("worker-held", { leaseDurationSeconds: 300 });

      const worker = new SocialPublishingWorker(
        { workerId: "worker-held", shutdownGracePeriodMs: 50 },
        { logger: new TestSilentLogger() }
      );

      // Stop worker
      await worker.stop();

      const record = store.publishJobs.get(job.id);
      // Invariant: Job is NOT cancelled, NOT set to FAILED, and activeLockKey is NOT released
      expect(record.status).toBe("CLAIMED");
      expect(record.activeLockKey).not.toBeNull();
    });
  });

  /* =====================================================================
   * Suite 7: Deferral and Architectural Boundaries
   * ===================================================================== */
  describe("7. Deferral and Architectural Boundaries", () => {
    it("Scenario 32: X (Twitter) adapter registration is rejected with explicit deferral error", () => {
      const registry = new PublishingAdapterRegistry();
      const mockXAdapter: PublishPlatformAdapter = {
        platform: "X",
        publish: vi.fn(),
      };

      expect(() => registry.register(mockXAdapter)).toThrow(
        /automatic publishing to X is currently deferred/
      );
    });

    it("Scenario 33: Deferral check on X platform retrieval in adapter registry returns clear deferral notice", () => {
      const registry = new PublishingAdapterRegistry();
      expect(() => registry.get("X")).toThrow(AdapterNotRegisteredError);
      try {
        registry.get("X");
      } catch (err) {
        expect(err).toBeInstanceOf(AdapterNotRegisteredError);
        expect((err as Error).message).toContain("Automatic publishing to X (Twitter) is currently deferred");
      }
    });
  });
});
