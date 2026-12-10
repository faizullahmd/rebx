import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

// Ensure server-only doesn't throw in test runner
vi.mock("server-only", () => ({}));

// Mock database storage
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
    videoUrl: "https://storage.rebx.app/renders/villa-9-16.mp4",
    duration: 35,
    aspectRatio: "9:16",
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
  });
  accounts.set("acc_youtube_1", {
    id: "acc_youtube_1",
    platform: "YOUTUBE",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "yt_channel_456",
    platformAccountName: "Official REBX YouTube",
    platformAccountHandle: "@rebx_tv",
  });
  accounts.set("acc_facebook_1", {
    id: "acc_facebook_1",
    platform: "FACEBOOK",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "fb_page_789",
    platformAccountName: "Official REBX Facebook",
    platformAccountHandle: "rebx_fb",
  });
  accounts.set("acc_x_1", {
    id: "acc_x_1",
    platform: "X",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "x_profile_999",
    platformAccountName: "Official REBX X",
    platformAccountHandle: "@rebx_app",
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
  return {
    prisma: {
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
          for (const j of store.publishJobs.values()) {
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
        count: vi.fn(async ({ where }: any = {}) => {
          let results = Array.from(store.publishJobs.values());
          if (where) {
            if (where.isDeleted !== undefined) {
              results = results.filter((j) => j.isDeleted === where.isDeleted);
            }
          }
          return results.length;
        }),
        create: vi.fn(async ({ data }: any) => {
          // Check unique publishRequestId
          for (const existing of store.publishJobs.values()) {
            if (existing.publishRequestId === data.publishRequestId) {
              throw new Prisma.PrismaClientKnownRequestError(
                "Unique constraint failed on publishRequestId",
                {
                  code: "P2002",
                  clientVersion: "5.x",
                  meta: { target: ["publishRequestId"] },
                }
              );
            }
          }

          // Check unique activeLockKey
          if (data.activeLockKey) {
            for (const existing of store.publishJobs.values()) {
              if (existing.activeLockKey === data.activeLockKey) {
                throw new Prisma.PrismaClientKnownRequestError(
                  "Unique constraint failed on activeLockKey",
                  {
                    code: "P2002",
                    clientVersion: "5.x",
                    meta: { target: ["activeLockKey"] },
                  }
                );
              }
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

          // Increment helper
          const updated = { ...existing };
          for (const key of Object.keys(data)) {
            if (data[key] && typeof data[key] === "object" && "increment" in data[key]) {
              updated[key] = (existing[key] || 0) + data[key].increment;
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
            if (where.workerId && j.workerId !== where.workerId) continue;
            if (where.leaseVersion !== undefined && j.leaseVersion !== where.leaseVersion) continue;
            if (where.leaseExpiresAt?.gt) {
              if (!j.leaseExpiresAt || new Date(j.leaseExpiresAt).getTime() <= where.leaseExpiresAt.gt.getTime()) {
                continue;
              }
            }

            const updated = { ...j };
            for (const key of Object.keys(data)) {
              if (data[key] && typeof data[key] === "object" && "increment" in data[key]) {
                updated[key] = (j[key] || 0) + data[key].increment;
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
        delete: vi.fn(async ({ where }: any) => {
          const j = store.publishJobs.get(where.id);
          if (!j) throw new Error("Record not found");
          // Check onDelete: RESTRICT invariants
          for (const a of store.attempts.values()) {
            if (a.jobId === where.id) {
              throw new Error("Foreign key constraint failed on onDelete: RESTRICT: SocialPublishAttempt records exist.");
            }
          }
          for (const r of store.resolutions.values()) {
            if (r.jobId === where.id) {
              throw new Error("Foreign key constraint failed on onDelete: RESTRICT: SocialPublishResolution records exist.");
            }
          }
          store.publishJobs.delete(where.id);
          return j;
        }),
      },
      socialPublishAttempt: {
        findUnique: vi.fn(async ({ where }: any) => {
          if (where.jobId_attemptNumber) {
            for (const a of store.attempts.values()) {
              if (
                a.jobId === where.jobId_attemptNumber.jobId &&
                a.attemptNumber === where.jobId_attemptNumber.attemptNumber
              ) {
                return { ...a };
              }
            }
          }
          return null;
        }),
        create: vi.fn(async ({ data }: any) => {
          const id = `att_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          const record = {
            id,
            status: "CLAIMED",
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
            startedAt: data.startedAt || new Date(),
          };
          store.attempts.set(id, record);
          return { ...record };
        }),
        update: vi.fn(async ({ where, data }: any) => {
          let foundKey: string | null = null;
          if (where.id) {
            foundKey = where.id;
          } else if (where.jobId_attemptNumber) {
            for (const [k, a] of store.attempts.entries()) {
              if (
                a.jobId === where.jobId_attemptNumber.jobId &&
                a.attemptNumber === where.jobId_attemptNumber.attemptNumber
              ) {
                foundKey = k;
                break;
              }
            }
          }
          if (!foundKey || !store.attempts.has(foundKey)) {
            throw new Error("Attempt record not found");
          }
          const existing = store.attempts.get(foundKey);
          const updated = { ...existing, ...data };
          store.attempts.set(foundKey, updated);
          return { ...updated };
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const [id, a] of store.attempts.entries()) {
            if (where.jobId && a.jobId !== where.jobId) continue;
            if (where.attemptNumber && a.attemptNumber !== where.attemptNumber) continue;

            store.attempts.set(id, { ...a, ...data });
            count++;
          }
          return { count };
        }),
      },
      socialPublishResolution: {
        create: vi.fn(async ({ data }: any) => {
          const id = `res_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          const record = {
            id,
            ...data,
            createdAt: new Date(),
          };
          store.resolutions.set(id, record);
          return { ...record };
        }),
        findMany: vi.fn(async ({ where }: any = {}) => {
          let results = Array.from(store.resolutions.values());
          if (where?.jobId) {
            results = results.filter((r) => r.jobId === where.jobId);
          }
          return results;
        }),
      },
    },
  };
});

import { prisma } from "@/lib/prisma";
const mockPrisma = prisma;

import {
  createSocialPublishJob,
  computePublishContentHash,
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
  resolvePublishJobAsPublished,
  confirmNotPublishedAndRetry,
  cancelPublishJob,
  softDeletePublishJob,
  listSocialPublishJobs,
  getActivePublishJobForTarget,
  OptimisticLeaseLostError,
  PublishConcurrencyConflictError,
  JobValidationError,
} from "@/lib/data/social-publishing";
import { decryptToken } from "@/lib/security/encryption";

describe("REBX Phase 3A: Database & Data Access Layer Comprehensive Verification (37 Cases)", () => {
  beforeEach(() => {
    store = initStore();
    vi.clearAllMocks();
  });

  /* ------------------------------------------------------------------
   * Group 1: 5-Point Idempotency & Request Validation (Tests 1 - 6)
   * ------------------------------------------------------------------ */
  describe("1. 5-Point publishRequestId Validation & Idempotency", () => {
    it("1. publishRequestId idempotency: identical request returns existing job without creating duplicate", async () => {
      const requestId = "req_fixed_uuid_101";
      const params = {
        publishRequestId: requestId,
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Exclusive Palm Villa Tour",
        caption: "Check out this luxury property!",
        tags: ["luxury", "realestate"],
      };

      const job1 = await createSocialPublishJob(params);
      expect(job1).toBeDefined();
      expect(job1.publishRequestId).toBe(requestId);
      expect(store.publishJobs.size).toBe(1);

      // Replay exact same request
      const job2 = await createSocialPublishJob(params);
      expect(job2.id).toBe(job1.id);
      expect(store.publishJobs.size).toBe(1); // No new job created
    });

    it("2. publishRequestId conflict: same requestId with different contentHash throws 409 Conflict", async () => {
      const requestId = "req_conflict_hash_102";
      await createSocialPublishJob({
        publishRequestId: requestId,
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Original Title",
      });

      await expect(
        createSocialPublishJob({
          publishRequestId: requestId,
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_1",
          socialAccountId: "acc_instagram_1",
          title: "Conflicting Modified Title", // Alters content hash
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });

    it("3. publishRequestId conflict: same requestId with different adminId throws 409 Conflict", async () => {
      const requestId = "req_conflict_admin_103";
      await createSocialPublishJob({
        publishRequestId: requestId,
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Tour",
      });

      // Register admin 99 and account
      store.users.set(99, { id: 99, name: "Admin Bob", email: "bob@rebx.app" });
      store.accounts.set("acc_instagram_99", {
        id: "acc_instagram_99",
        platform: "INSTAGRAM",
        status: "CONNECTED",
        connectedByAdminId: 99,
      });

      await expect(
        createSocialPublishJob({
          publishRequestId: requestId,
          adminId: 99, // Different admin
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_1",
          socialAccountId: "acc_instagram_99",
          title: "Tour",
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });

    it("4. publishRequestId conflict: same requestId with different projectId throws 409 Conflict", async () => {
      const requestId = "req_conflict_proj_104";
      await createSocialPublishJob({
        publishRequestId: requestId,
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Tour",
      });

      store.projects.set("proj_second_villa", { id: "proj_second_villa", title: "Second Villa" });

      await expect(
        createSocialPublishJob({
          publishRequestId: requestId,
          adminId: 42,
          projectId: "proj_second_villa", // Different project
          renderJobId: "render_job_1",
          socialAccountId: "acc_instagram_1",
          title: "Tour",
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });

    it("5. publishRequestId conflict: same requestId with different renderJobId throws 409 Conflict", async () => {
      const requestId = "req_conflict_render_105";
      await createSocialPublishJob({
        publishRequestId: requestId,
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Tour",
      });

      store.renderJobs.set("render_job_2", {
        id: "render_job_2",
        projectId: "proj_luxury_villa",
        status: "COMPLETED",
        videoUrl: "https://storage.rebx.app/renders/villa-16-9.mp4",
      });

      await expect(
        createSocialPublishJob({
          publishRequestId: requestId,
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_2", // Different render job
          socialAccountId: "acc_instagram_1",
          title: "Tour",
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });

    it("6. publishRequestId conflict: same requestId with different socialAccountId throws 409 Conflict", async () => {
      const requestId = "req_conflict_account_106";
      await createSocialPublishJob({
        publishRequestId: requestId,
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Tour",
      });

      await expect(
        createSocialPublishJob({
          publishRequestId: requestId,
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_1",
          socialAccountId: "acc_youtube_1", // Different social account
          title: "Tour",
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });
  });

  /* ------------------------------------------------------------------
   * Group 2: Active Lock Key Mutual Exclusion (Tests 7 - 12)
   * ------------------------------------------------------------------ */
  describe("2. Active Lock Key Mutual Exclusion Lifecycle", () => {
    it("7. Active lock key mutual exclusion: simultaneous publishes for same renderJobId + socialAccountId conflict", async () => {
      // First publish job succeeds
      const job1 = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Initial Post",
      });
      expect(job1.activeLockKey).toBe("render_job_1_acc_instagram_1");

      // Second publish job with different publishRequestId fails with active lock conflict
      await expect(
        createSocialPublishJob({
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_1",
          socialAccountId: "acc_instagram_1",
          title: "Another Attempt Post",
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });

    it("8. Active lock key release on PUBLISHED: successful publication clears activeLockKey, allowing subsequent publish", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Post to Publish",
      });

      await claimPendingPublishJob("worker_pub", { jobId: job.id });

      // Transition to PUBLISHED
      await transitionJobToPublished({
        jobId: job.id,
        workerId: "worker_pub",
        verificationType: "API_VERIFIED",
        platformPostId: "ig_post_888",
        publishedUrl: "https://instagram.com/p/ig_post_888",
      });

      const refreshed = store.publishJobs.get(job.id);
      expect(refreshed.status).toBe("PUBLISHED");
      expect(refreshed.activeLockKey).toBeNull();

      // Subsequent job for same target succeeds now that lock was released
      const job2 = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Subsequent Post",
      });
      expect(job2.id).not.toBe(job.id);
      expect(job2.activeLockKey).toBe("render_job_1_acc_instagram_1");
    });

    it("9. Active lock key release on FAILED: terminal failure clears activeLockKey", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Failing Post",
      });

      await claimPendingPublishJob("worker_1", { jobId: job.id });

      await failPublishAttempt({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_1",
        errorMessage: "Permanent unrecoverable API error",
        isRetryable: false,
      });

      const refreshed = store.publishJobs.get(job.id);
      expect(refreshed.status).toBe("FAILED");
      expect(refreshed.activeLockKey).toBeNull();
    });

    it("10. Active lock key release on CANCELLED: cancellation clears activeLockKey", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Cancelled Post",
      });

      await cancelPublishJob({
        jobId: job.id,
        adminId: 42,
        reason: "User changed mind",
      });

      const refreshed = store.publishJobs.get(job.id);
      expect(refreshed.status).toBe("CANCELLED");
      expect(refreshed.activeLockKey).toBeNull();
    });

    it("11. Active lock key RETAINED on UNKNOWN_OUTCOME: activeLockKey is NOT cleared when job enters UNKNOWN_OUTCOME", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Ambiguous Post",
      });

      await claimPendingPublishJob("worker_1", { jobId: job.id });

      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_1",
        reason: "HTTP gateway timeout during media publish dispatch",
      });

      const refreshed = store.publishJobs.get(job.id);
      expect(refreshed.status).toBe("UNKNOWN_OUTCOME");
      // CRITICAL: activeLockKey must still be held!
      expect(refreshed.activeLockKey).toBe("render_job_1_acc_instagram_1");
    });

    it("12. Attempt to publish while UNKNOWN_OUTCOME active: rejected with 409 Conflict due to retained activeLockKey", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Ambiguous Post",
      });

      await claimPendingPublishJob("worker_1", { jobId: job.id });

      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_1",
        reason: "Socket closed abruptly",
      });

      // Attempting to publish again for same render job and social account is blocked!
      await expect(
        createSocialPublishJob({
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_1",
          socialAccountId: "acc_instagram_1",
          title: "New Parallel Publish Attempt",
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });
  });

  /* ------------------------------------------------------------------
   * Group 3: X (Twitter) Deferral Enforcement (Test 13)
   * ------------------------------------------------------------------ */
  describe("3. Platform Deferral Rules", () => {
    it("13. X platform deferral: creating publish job for X rejects with exact approved message", async () => {
      await expect(
        createSocialPublishJob({
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_1",
          socialAccountId: "acc_x_1",
          title: "Tweet Post",
        })
      ).rejects.toThrow(
        "Automatic publishing to X (Twitter) is currently deferred. Please use the manual sharing card below."
      );
    });
  });

  /* ------------------------------------------------------------------
   * Group 4: Worker Leases, Concurrency & Heartbeats (Tests 14 - 18)
   * ------------------------------------------------------------------ */
  describe("4. Worker Lease Management & Heartbeats", () => {
    it("14. Worker lease acquisition: atomic conditional claim on PENDING job sets CLAIMED, workerId, leaseExpiresAt, increments leaseVersion, creates Attempt 1", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video",
      });
      expect(job.status).toBe("PENDING");
      expect(job.leaseVersion).toBe(1);

      const claimResult = await claimPendingPublishJob("worker_alpha", {
        jobId: job.id,
        leaseDurationSeconds: 180,
      });

      expect(claimResult).not.toBeNull();
      expect(claimResult!.job.status).toBe("CLAIMED");
      expect(claimResult!.job.workerId).toBe("worker_alpha");
      expect(claimResult!.job.leaseVersion).toBe(2);
      expect(claimResult!.job.leaseExpiresAt).toBeDefined();

      expect(claimResult!.attempt).toBeDefined();
      expect(claimResult!.attempt.attemptNumber).toBe(1);
      expect(claimResult!.attempt.workerId).toBe("worker_alpha");
      expect(claimResult!.attempt.status).toBe("CLAIMED");
    });

    it("15. Concurrent worker claims: two workers race to claim the same PENDING job -> exactly one wins, second gets null", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video Concurrent Claim",
      });

      // Worker 1 and Worker 2 race
      const [res1, res2] = await Promise.all([
        claimPendingPublishJob("worker_fast", { jobId: job.id }),
        claimPendingPublishJob("worker_slow", { jobId: job.id }),
      ]);

      const winners = [res1, res2].filter((r) => r !== null);
      const losers = [res1, res2].filter((r) => r === null);

      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(1);
    });

    it("16. Worker lease heartbeat: renewPublishJobLease extends leaseExpiresAt and increments leaseVersion when expectedLeaseVersion matches", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_facebook_1",
        title: "Facebook Video",
      });

      const claim = await claimPendingPublishJob("worker_beta", {
        jobId: job.id,
        leaseDurationSeconds: 100,
      });
      const initialLeaseExpiry = claim!.job.leaseExpiresAt!;
      const currentLeaseVersion = claim!.job.leaseVersion;

      // Renew lease
      const renewed = await renewPublishJobLease(
        job.id,
        "worker_beta",
        currentLeaseVersion,
        300
      );

      expect(renewed.leaseVersion).toBe(currentLeaseVersion + 1);
      expect(new Date(renewed.leaseExpiresAt!).getTime()).toBeGreaterThan(
        new Date(initialLeaseExpiry).getTime()
      );
    });

    it("17. Stale worker rejected on renewal: worker with old leaseVersion throws OptimisticLeaseLostError", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_facebook_1",
        title: "Facebook Video",
      });

      const claim = await claimPendingPublishJob("worker_beta", { jobId: job.id });

      // Outdated expected version (e.g. 99 instead of 2)
      await expect(
        renewPublishJobLease(job.id, "worker_beta", 99, 300)
      ).rejects.toThrow(OptimisticLeaseLostError);
    });

    it("18. Expired worker rejected on renewal: worker whose lease has expired cannot renew without valid lease", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_facebook_1",
        title: "Facebook Video",
      });

      const claim = await claimPendingPublishJob("worker_beta", { jobId: job.id });

      // Force lease expiration into the past
      const stored = store.publishJobs.get(job.id);
      stored.leaseExpiresAt = new Date(Date.now() - 5000);
      store.publishJobs.set(job.id, stored);

      await expect(
        renewPublishJobLease(job.id, "worker_beta", claim!.job.leaseVersion, 300)
      ).rejects.toThrow(OptimisticLeaseLostError);
    });
  });

  /* ------------------------------------------------------------------
   * Group 5: Invariant Publication Transitions (Tests 19 - 24)
   * ------------------------------------------------------------------ */
  describe("5. Invariant-Guarded Publication Transitions", () => {
    it("19. Transition to PUBLISHED requires verificationType: throws error if verificationType is missing or invalid", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Post",
      });

      await expect(
        transitionJobToPublished({
          jobId: job.id,
          verificationType: "" as any,
          platformPostId: "ig_123",
          publishedUrl: "https://instagram.com/p/123",
        })
      ).rejects.toThrow(JobValidationError);
    });

    it("20. Transition to PUBLISHED requires platformPostId: throws error if empty", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Post",
      });

      await expect(
        transitionJobToPublished({
          jobId: job.id,
          verificationType: "API_VERIFIED",
          platformPostId: "   ", // whitespace only
          publishedUrl: "https://instagram.com/p/123",
        })
      ).rejects.toThrow(JobValidationError);
    });

    it("21. Transition to PUBLISHED requires publishedUrl: throws error if empty", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Post",
      });

      await expect(
        transitionJobToPublished({
          jobId: job.id,
          verificationType: "API_VERIFIED",
          platformPostId: "ig_123",
          publishedUrl: "",
        })
      ).rejects.toThrow(JobValidationError);
    });

    it("22. Transition to PUBLISHED updates attempt to SUCCEEDED and clears activeLockKey", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Post",
      });

      await claimPendingPublishJob("worker_gamma", { jobId: job.id });

      const published = await transitionJobToPublished({
        jobId: job.id,
        workerId: "worker_gamma",
        verificationType: "API_VERIFIED",
        platformPostId: "ig_post_999",
        publishedUrl: "https://instagram.com/p/ig_post_999",
      });

      expect(published.status).toBe("PUBLISHED");
      expect(published.activeLockKey).toBeNull();

      const attempt = Array.from(store.attempts.values()).find((a) => a.jobId === job.id);
      expect(attempt.status).toBe("SUCCEEDED");
      expect(attempt.platformPostId).toBe("ig_post_999");
      expect(attempt.publishedUrl).toBe("https://instagram.com/p/ig_post_999");
    });

    it("23. Transition to PUBLISHED with ADMIN_ATTESTED creates SocialPublishResolution record", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Post",
      });

      await transitionJobToPublished({
        jobId: job.id,
        verificationType: "ADMIN_ATTESTED",
        platformPostId: "manual_post_id",
        publishedUrl: "https://instagram.com/p/manual_post_id",
        adminId: 42,
        resolutionNotes: "Admin verified live link in mobile app",
      });

      const resolutions = Array.from(store.resolutions.values()).filter((r) => r.jobId === job.id);
      expect(resolutions).toHaveLength(1);
      expect(resolutions[0].verificationType).toBe("ADMIN_ATTESTED");
      expect(resolutions[0].resolutionType).toBe("RESOLVE_AS_PUBLISHED");
      expect(resolutions[0].historicalResolvedByAdminName).toBe("Admin Alice");
    });

    it("24. Stale worker cannot transition to PUBLISHED: worker with outdated leaseVersion / expired lease is rejected with OptimisticLeaseLostError", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Post",
      });

      await claimPendingPublishJob("worker_delta", { jobId: job.id });

      // Outdated expected lease version
      await expect(
        transitionJobToPublished({
          jobId: job.id,
          workerId: "worker_delta",
          expectedLeaseVersion: 99,
          verificationType: "API_VERIFIED",
          platformPostId: "post_1",
          publishedUrl: "https://instagram.com/p/1",
        })
      ).rejects.toThrow(OptimisticLeaseLostError);
    });
  });

  /* ------------------------------------------------------------------
   * Group 6: Markers & Ambiguous Failure (Tests 25 - 27)
   * ------------------------------------------------------------------ */
  describe("6. Dispatch Markers & Ambiguous Outcome Handling", () => {
    it("25. Record dispatch marker (Stage A): stores dispatchOperation and dispatchedAt", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video",
      });

      await claimPendingPublishJob("worker_upload", { jobId: job.id });

      const attempt = await recordPublishAttemptDispatch({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_upload",
        dispatchOperation: "YOUTUBE_VIDEOS_INSERT",
      });

      expect(attempt.dispatchOperation).toBe("YOUTUBE_VIDEOS_INSERT");
      expect(attempt.dispatchedAt).toBeDefined();

      const refreshedJob = store.publishJobs.get(job.id);
      expect(refreshedJob.status).toBe("PROCESSING");
    });

    it("26. Record session marker (Stage B): stores platformExternalId and transparently encrypted session data", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video",
      });

      await claimPendingPublishJob("worker_upload", { jobId: job.id });

      const attempt = await recordPublishAttemptSession({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_upload",
        platformExternalId: "yt_upload_session_abc123",
        sessionData: { uploadUri: "https://upload.youtube.com/resumable/123", chunkOffset: 1048576 },
      });

      expect(attempt.platformExternalId).toBe("yt_upload_session_abc123");
      expect(attempt.encryptedSessionData).toBeDefined();
      expect(attempt.encryptedSessionData).toContain("v1:");

      const decrypted = decryptToken(attempt.encryptedSessionData!);
      const parsed = JSON.parse(decrypted);
      expect(parsed.uploadUri).toBe("https://upload.youtube.com/resumable/123");
      expect(parsed.chunkOffset).toBe(1048576);
    });

    it("27. Abort ambiguous outcome: moves attempt to ABORTED_AMBIGUOUS and job to UNKNOWN_OUTCOME", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video",
      });

      await claimPendingPublishJob("worker_upload", { jobId: job.id });

      const updatedJob = await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_upload",
        reason: "Network connection terminated while waiting for platform 200 OK",
      });

      expect(updatedJob.status).toBe("UNKNOWN_OUTCOME");
      const attempt = Array.from(store.attempts.values()).find((a) => a.jobId === job.id);
      expect(attempt.status).toBe("ABORTED_AMBIGUOUS");
    });
  });

  /* ------------------------------------------------------------------
   * Group 7: Worker Recovery & Safe Retry (Tests 28 - 30)
   * ------------------------------------------------------------------ */
  describe("7. Automated Worker Recovery Procedure", () => {
    it("28. Worker recovery: expired CLAIMED job without dispatch marker resets to PENDING for retry", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "No Dispatch Job",
      });

      await claimPendingPublishJob("worker_crashed", { jobId: job.id });

      // Expire lease
      const stored = store.publishJobs.get(job.id);
      stored.leaseExpiresAt = new Date(Date.now() - 10000);
      store.publishJobs.set(job.id, stored);

      const recovery = await recoverStalePublishJobs();
      expect(recovery.recovered).toBe(1);
      expect(recovery.movedToUnknown).toBe(0);

      const recoveredJob = store.publishJobs.get(job.id);
      expect(recoveredJob.status).toBe("PENDING");
      expect(recoveredJob.workerId).toBeNull();
      expect(recoveredJob.retryCount).toBe(1);
    });

    it("29. Worker recovery: expired job WITH dispatch marker moves to UNKNOWN_OUTCOME (does not auto-retry)", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Dispatched Job",
      });

      await claimPendingPublishJob("worker_crashed_after_dispatch", { jobId: job.id });

      // Mark dispatch intent
      await recordPublishAttemptDispatch({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_crashed_after_dispatch",
        dispatchOperation: "MEDIA_PUBLISH_CONTAINER",
      });

      // Expire lease
      const stored = store.publishJobs.get(job.id);
      stored.leaseExpiresAt = new Date(Date.now() - 10000);
      store.publishJobs.set(job.id, stored);

      const recovery = await recoverStalePublishJobs();
      expect(recovery.movedToUnknown).toBe(1);

      const recoveredJob = store.publishJobs.get(job.id);
      expect(recoveredJob.status).toBe("UNKNOWN_OUTCOME");
      // Retains activeLockKey to prevent duplicate publications!
      expect(recoveredJob.activeLockKey).toBe("render_job_1_acc_instagram_1");
    });

    it("30. Worker recovery: retry count exceeded transitions job to FAILED", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Max Retries Job",
        maxRetries: 1,
      });

      await claimPendingPublishJob("worker_fail", { jobId: job.id });

      // Simulate retry count already at 1
      const stored = store.publishJobs.get(job.id);
      stored.retryCount = 1;
      stored.leaseExpiresAt = new Date(Date.now() - 10000);
      store.publishJobs.set(job.id, stored);

      const recovery = await recoverStalePublishJobs();
      expect(recovery.recovered).toBe(1);

      const failedJob = store.publishJobs.get(job.id);
      expect(failedJob.status).toBe("FAILED");
      expect(failedJob.activeLockKey).toBeNull();
    });
  });

  /* ------------------------------------------------------------------
   * Group 8: Admin Resolution & Retries (Tests 31 - 32)
   * ------------------------------------------------------------------ */
  describe("8. Admin Resolution Primitives", () => {
    it("31. Admin resolution: resolvePublishJobAsPublished transitions UNKNOWN_OUTCOME to PUBLISHED, clears lock, logs resolution", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_facebook_1",
        title: "FB Post",
      });

      await claimPendingPublishJob("worker_1", { jobId: job.id });

      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_1",
        reason: "Timeout",
      });

      const resolved = await resolvePublishJobAsPublished({
        jobId: job.id,
        adminId: 42,
        suppliedPostUrlOrId: "https://facebook.com/watch/?v=987654321",
        resolutionNotes: "Verified published post directly on Facebook Page",
      });

      expect(resolved.status).toBe("PUBLISHED");
      expect(resolved.activeLockKey).toBeNull();
      expect(resolved.verificationType).toBe("ADMIN_ATTESTED");

      const resolutions = Array.from(store.resolutions.values()).filter((r) => r.jobId === job.id);
      expect(resolutions).toHaveLength(1);
      expect(resolutions[0].resolutionType).toBe("RESOLVE_AS_PUBLISHED");
    });

    it("32. Admin resolution: confirmNotPublishedAndRetry creates resolution, increments attemptNumber, resets to PENDING, preserves lock", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_facebook_1",
        title: "FB Post Retry",
      });

      await claimPendingPublishJob("worker_1", { jobId: job.id });

      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_1",
        reason: "Timeout",
      });

      const retried = await confirmNotPublishedAndRetry({
        jobId: job.id,
        adminId: 42,
        resolutionNotes: "Checked Facebook Creator Studio; no post was created. Safe to retry.",
      });

      expect(retried.status).toBe("PENDING");
      expect(retried.currentAttemptNumber).toBe(2);
      expect(retried.activeLockKey).toBe("render_job_1_acc_facebook_1");
      expect(retried.publishRequestId).toBe(job.publishRequestId);
      expect(retried.contentHash).toBe(job.contentHash);

      const resolutions = Array.from(store.resolutions.values()).filter((r) => r.jobId === job.id);
      expect(resolutions).toHaveLength(1);
      expect(resolutions[0].resolutionType).toBe("CONFIRMED_NOT_PUBLISHED_RETRY");
    });
  });

  /* ------------------------------------------------------------------
   * Group 9: Historical Snapshots, Immutability & Soft Deletes (Tests 33 - 37)
   * ------------------------------------------------------------------ */
  describe("9. Audit History, Immutability & Soft Deletion", () => {
    it("33. Historical snapshot immutability: modifying social account or project does not alter historical snapshot fields on the job", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Reel",
      });

      expect(job.historicalAccountName).toBe("Official REBX Instagram");
      expect(job.historicalProjectTitle).toBe("Luxury Palm Villa Walkthrough");

      // Mutate original account and project in database
      const account = store.accounts.get("acc_instagram_1");
      account.platformAccountName = "CHANGED ACCOUNT NAME";
      store.accounts.set("acc_instagram_1", account);

      const project = store.projects.get("proj_luxury_villa");
      project.title = "CHANGED PROJECT TITLE";
      store.projects.set("proj_luxury_villa", project);

      // Re-read job from store: historical snapshots remain intact!
      const reRead = store.publishJobs.get(job.id);
      expect(reRead.historicalAccountName).toBe("Official REBX Instagram");
      expect(reRead.historicalProjectTitle).toBe("Luxury Palm Villa Walkthrough");
    });

    it("34. Attempt records are immutable: Attempt onDelete: Restrict prevents deletion of job with existing attempts", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Reel",
      });

      await claimPendingPublishJob("worker_alpha", { jobId: job.id });

      // Attempting to delete job with child attempts fails with foreign key Restrict error
      await expect(
        mockPrisma.socialPublishJob.delete({ where: { id: job.id } })
      ).rejects.toThrow(/onDelete: RESTRICT/);
    });

    it("35. Resolution records are immutable: Resolution onDelete: Restrict prevents deletion", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Reel",
      });

      await claimPendingPublishJob("w1", { jobId: job.id });

      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "w1",
        reason: "Ambiguous",
      });

      await confirmNotPublishedAndRetry({
        jobId: job.id,
        adminId: 42,
        resolutionNotes: "Confirmed not published",
      });

      await expect(
        mockPrisma.socialPublishJob.delete({ where: { id: job.id } })
      ).rejects.toThrow(/onDelete: RESTRICT/);
    });

    it("36. Soft delete: softDeletePublishJob marks isDeleted=true, clears activeLockKey, preserves all audit history", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Reel",
      });

      const softDeleted = await softDeletePublishJob(job.id, 42);
      expect(softDeleted.isDeleted).toBe(true);
      expect(softDeleted.deletedAt).toBeDefined();
      expect(softDeleted.activeLockKey).toBeNull();

      // Original record still exists in store
      expect(store.publishJobs.has(job.id)).toBe(true);
    });

    it("37. List query excludes soft-deleted jobs by default", async () => {
      const job1 = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Reel 1",
      });

      await claimPendingPublishJob("worker_pub1", { jobId: job1.id });
      await transitionJobToPublished({
        jobId: job1.id,
        workerId: "worker_pub1",
        verificationType: "API_VERIFIED",
        platformPostId: "post_1",
        publishedUrl: "https://instagram.com/p/1",
      });

      const job2 = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Reel 2",
      });

      await softDeletePublishJob(job1.id, 42);

      const defaultList = await listSocialPublishJobs();
      expect(defaultList.jobs.map((j) => j.id)).toContain(job2.id);
      expect(defaultList.jobs.map((j) => j.id)).not.toContain(job1.id);

      const withDeleted = await listSocialPublishJobs({ includeDeleted: true });
      expect(withDeleted.jobs.map((j) => j.id)).toContain(job1.id);
      expect(withDeleted.jobs.map((j) => j.id)).toContain(job2.id);
    });
  });

  /* ------------------------------------------------------------------
   * Group 10: Focused Safety Audit & Invariant Enforcement (Tests 38 - 48)
   * ------------------------------------------------------------------ */
  describe("10. Focused Safety Audit & Edge Case Verification", () => {
    it("38. Cancellation safety: cancelPublishJob rejects jobs in non-PENDING states", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Villa Reel",
      });

      // Claim job -> status becomes CLAIMED
      await claimPendingPublishJob("worker_active", { jobId: job.id });

      // Attempting to cancel CLAIMED job must fail
      await expect(
        cancelPublishJob({ jobId: job.id, adminId: 42, reason: "Attempt cancel on claimed" })
      ).rejects.toThrow(JobValidationError);

      // Transition to UNKNOWN_OUTCOME
      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_active",
        reason: "Indeterminate state",
      });

      // Attempting to cancel UNKNOWN_OUTCOME job must fail
      await expect(
        cancelPublishJob({ jobId: job.id, adminId: 42, reason: "Attempt cancel on unknown" })
      ).rejects.toThrow(JobValidationError);
    });

    it("39. Soft delete safety: softDeletePublishJob rejects actively executing jobs (CLAIMED or PROCESSING)", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Active Job",
      });

      await claimPendingPublishJob("worker_running", { jobId: job.id });

      await expect(softDeletePublishJob(job.id, 42)).rejects.toThrow(
        JobValidationError
      );
    });

    it("40. Soft delete safety: softDeletePublishJob retains activeLockKey on UNKNOWN_OUTCOME to block duplicate publishing", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Ambiguous Outcome Job",
      });

      await claimPendingPublishJob("worker_ambiguous", { jobId: job.id });
      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_ambiguous",
        reason: "Platform gateway timeout",
      });

      // Soft delete the UNKNOWN_OUTCOME job
      const deletedJob = await softDeletePublishJob(job.id, 42);
      expect(deletedJob.isDeleted).toBe(true);
      // Critical check: activeLockKey MUST NOT be cleared!
      expect(deletedJob.activeLockKey).toBe("render_job_1_acc_instagram_1");

      // Verify a new job for the same target is blocked by the retained lock!
      await expect(
        createSocialPublishJob({
          adminId: 42,
          projectId: "proj_luxury_villa",
          renderJobId: "render_job_1",
          socialAccountId: "acc_instagram_1",
          title: "Duplicate Publish Attempt",
        })
      ).rejects.toThrow(PublishConcurrencyConflictError);
    });

    it("41. Heartbeat lease expiry rejection: heartbeatPublishJob throws OptimisticLeaseLostError when lease is expired", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video",
      });

      await claimPendingPublishJob("worker_hb", { jobId: job.id });

      // Expire lease
      const stored = store.publishJobs.get(job.id);
      stored.leaseExpiresAt = new Date(Date.now() - 5000);
      store.publishJobs.set(job.id, stored);

      await expect(heartbeatPublishJob(job.id, "worker_hb")).rejects.toThrow(
        OptimisticLeaseLostError
      );
    });

    it("42. Heartbeat inactive status rejection: heartbeatPublishJob throws OptimisticLeaseLostError when job is not active", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video",
      });

      await claimPendingPublishJob("worker_hb2", { jobId: job.id });
      await abortPublishAttemptAmbiguous({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_hb2",
        reason: "Ambiguous timeout",
      });

      await expect(heartbeatPublishJob(job.id, "worker_hb2")).rejects.toThrow(
        OptimisticLeaseLostError
      );
    });

    it("43. Progress lease expiry rejection: updatePublishJobProgress throws OptimisticLeaseLostError when lease is expired", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_youtube_1",
        title: "YouTube Video",
      });

      await claimPendingPublishJob("worker_progress", { jobId: job.id });

      // Expire lease
      const stored = store.publishJobs.get(job.id);
      stored.leaseExpiresAt = new Date(Date.now() - 5000);
      store.publishJobs.set(job.id, stored);

      await expect(
        updatePublishJobProgress(job.id, "worker_progress", 50, "UPLOADING")
      ).rejects.toThrow(OptimisticLeaseLostError);
    });

    it("44. Automatic retry attempt numbering: failPublishAttempt increments currentAttemptNumber and subsequent claim creates Attempt 2 without duplicate key collision", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Auto Retry Job",
        maxRetries: 3,
      });

      // Claim attempt 1
      const claim1 = await claimPendingPublishJob("worker_try1", { jobId: job.id });
      expect(claim1!.attempt.attemptNumber).toBe(1);

      // Attempt 1 fails with retryable error
      await failPublishAttempt({
        jobId: job.id,
        attemptNumber: 1,
        workerId: "worker_try1",
        errorMessage: "Transient platform rate limit",
        isRetryable: true,
      });

      const retryingJob = store.publishJobs.get(job.id);
      expect(retryingJob.status).toBe("PENDING");
      expect(retryingJob.currentAttemptNumber).toBe(2);
      expect(retryingJob.retryCount).toBe(1);

      // Worker 2 claims the retried job -> MUST create Attempt 2 cleanly
      const claim2 = await claimPendingPublishJob("worker_try2", { jobId: job.id });
      expect(claim2).not.toBeNull();
      expect(claim2!.attempt.attemptNumber).toBe(2);
      expect(claim2!.job.currentAttemptNumber).toBe(2);

      // Verify attempts in database
      const attempts = Array.from(store.attempts.values()).filter((a) => a.jobId === job.id);
      expect(attempts).toHaveLength(2);
      expect(attempts[0].attemptNumber).toBe(1);
      expect(attempts[0].status).toBe("FAILED");
      expect(attempts[1].attemptNumber).toBe(2);
      expect(attempts[1].status).toBe("CLAIMED");
    });

    it("45. Stale lease recovery attempt numbering: recoverStalePublishJobs increments currentAttemptNumber and subsequent claim creates Attempt 2", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_facebook_1",
        title: "Stale Worker Job",
      });

      // Claim attempt 1
      const claim1 = await claimPendingPublishJob("worker_stale1", { jobId: job.id });
      expect(claim1!.attempt.attemptNumber).toBe(1);

      // Expire lease without dispatch intent
      const stored = store.publishJobs.get(job.id);
      stored.leaseExpiresAt = new Date(Date.now() - 10000);
      store.publishJobs.set(job.id, stored);

      // Recover
      const recovery = await recoverStalePublishJobs();
      expect(recovery.recovered).toBe(1);

      const recoveredJob = store.publishJobs.get(job.id);
      expect(recoveredJob.status).toBe("PENDING");
      expect(recoveredJob.currentAttemptNumber).toBe(2);

      // Claim attempt 2
      const claim2 = await claimPendingPublishJob("worker_fresh", { jobId: job.id });
      expect(claim2!.attempt.attemptNumber).toBe(2);
    });

    it("46. Publication validation: transitionJobToPublished rejects API_VERIFIED when workerId is missing", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Test Post",
      });

      await claimPendingPublishJob("worker_x", { jobId: job.id });

      await expect(
        transitionJobToPublished({
          jobId: job.id,
          // workerId omitted
          verificationType: "API_VERIFIED",
          platformPostId: "post_123",
          publishedUrl: "https://instagram.com/p/123",
        })
      ).rejects.toThrow(JobValidationError);
    });

    it("47. Publication validation: transitionJobToPublished rejects API_VERIFIED when attempt is not in CLAIMED or PROCESSING", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Test Post",
      });

      await claimPendingPublishJob("worker_y", { jobId: job.id });
      // Simulate attempt transitioning to FAILED mid-flight
      const att = Array.from(store.attempts.values()).find((a) => a.jobId === job.id);
      att.status = "FAILED";
      store.attempts.set(att.id, att);

      // Attempt 1 is FAILED; worker cannot transition it to SUCCEEDED
      await expect(
        transitionJobToPublished({
          jobId: job.id,
          workerId: "worker_y",
          verificationType: "API_VERIFIED",
          platformPostId: "post_123",
          publishedUrl: "https://instagram.com/p/123",
        })
      ).rejects.toThrow(JobValidationError);
    });

    it("48. Publication validation: transitionJobToPublished rejects ADMIN_ATTESTED when adminId is missing or invalid", async () => {
      const job = await createSocialPublishJob({
        adminId: 42,
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_instagram_1",
        title: "Test Post",
      });

      // adminId missing
      await expect(
        transitionJobToPublished({
          jobId: job.id,
          verificationType: "ADMIN_ATTESTED",
          platformPostId: "post_123",
          publishedUrl: "https://instagram.com/p/123",
        })
      ).rejects.toThrow(JobValidationError);

      // adminId invalid (user 99999 does not exist)
      await expect(
        transitionJobToPublished({
          jobId: job.id,
          adminId: 99999,
          verificationType: "ADMIN_ATTESTED",
          platformPostId: "post_123",
          publishedUrl: "https://instagram.com/p/123",
        })
      ).rejects.toThrow(JobValidationError);
    });
  });
});
