import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const ADMIN_ID = 942001;
const OTHER_ADMIN_ID = 942002;
let currentRole: "ADMIN" | "AGENT" = "ADMIN";
let currentAdminId = ADMIN_ID;

vi.mock("@/lib/session", () => ({
  requireRole: vi.fn(async (role: string) => {
    if (currentRole !== role) throw new Error("Unauthorized");
    return { id: currentAdminId, name: "Retry Test Admin", email: "retry-admin@rebx.test", role };
  }),
}));

import { prisma } from "@/lib/prisma";
import {
  claimPendingPublishJob,
  failPublishAttempt,
  getLastAttemptErrors,
  PublishConcurrencyConflictError,
  retryFailedPublishJob,
} from "@/lib/data/social-publishing";
import { retryPublishJobAction } from "@/lib/actions/social-publishing";

const PREFIX = "retry-test-";
const PROJECT_ID = PREFIX + "project";
const RENDER_ID = PREFIX + "render";
const ACCOUNT_ID = PREFIX + "account";

async function cleanup() {
  await prisma.socialPublishResolution.deleteMany({ where: { jobId: { startsWith: PREFIX } } });
  await prisma.socialPublishAttempt.deleteMany({ where: { jobId: { startsWith: PREFIX } } });
  await prisma.socialPublishJob.deleteMany({ where: { id: { startsWith: PREFIX } } });
  await prisma.socialMediaAccount.deleteMany({ where: { id: { startsWith: PREFIX } } });
  await prisma.videoRenderJob.deleteMany({ where: { id: { startsWith: PREFIX } } });
  await prisma.videoProject.deleteMany({ where: { id: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { id: { in: [ADMIN_ID, OTHER_ADMIN_ID] } } });
}

async function seedJob(
  id: string,
  overrides: Partial<{
    status: "PENDING" | "PUBLISHED" | "FAILED" | "UNKNOWN_OUTCOME";
    activeLockKey: string | null;
    renderJobId: string | null;
    socialAccountId: string | null;
    retryCount: number;
    currentAttemptNumber: number;
  }> = {}
) {
  const status = overrides.status ?? "FAILED";
  return prisma.socialPublishJob.create({
    data: {
      id: PREFIX + id,
      publishRequestId: PREFIX + "req-" + id,
      activeLockKey: overrides.activeLockKey === undefined ? null : overrides.activeLockKey,
      contentHash: "hash",
      projectId: PROJECT_ID,
      renderJobId: overrides.renderJobId === undefined ? RENDER_ID : overrides.renderJobId,
      socialAccountId: overrides.socialAccountId === undefined ? ACCOUNT_ID : overrides.socialAccountId,
      initiatedByAdminId: ADMIN_ID,
      historicalPlatform: "YOUTUBE",
      historicalAccountName: "Test Channel",
      historicalProjectTitle: "Retry Test Project",
      contentSnapshot: {},
      status,
      stage: status === "FAILED" ? "FAILED" : "QUEUED",
      retryCount: overrides.retryCount ?? 3,
      currentAttemptNumber: overrides.currentAttemptNumber ?? 2,
      completedAt: status === "FAILED" ? new Date() : null,
    },
  });
}

beforeAll(async () => {
  await cleanup();
  await prisma.user.create({
    data: { id: ADMIN_ID, name: "Retry Test Admin", email: "retry-admin@rebx.test", passwordHash: "x", role: "ADMIN" },
  });
  await prisma.user.create({
    data: { id: OTHER_ADMIN_ID, name: "Other Admin", email: "retry-other@rebx.test", passwordHash: "x", role: "ADMIN" },
  });
  await prisma.videoProject.create({
    data: { id: PROJECT_ID, title: "Retry Test Project", createdById: ADMIN_ID },
  });
  await prisma.videoRenderJob.create({
    data: { id: RENDER_ID, projectId: PROJECT_ID, snapshot: {}, snapshotHash: "h", status: "COMPLETED" },
  });
  await prisma.socialMediaAccount.create({
    data: {
      id: ACCOUNT_ID,
      platform: "YOUTUBE",
      status: "CONNECTED",
      connectedByAdminId: ADMIN_ID,
      platformAccountName: "Test Channel",
    },
  });
});

beforeEach(async () => {
  currentRole = "ADMIN";
  currentAdminId = ADMIN_ID;
  await prisma.socialPublishResolution.deleteMany({ where: { jobId: { startsWith: PREFIX } } });
  await prisma.socialPublishAttempt.deleteMany({ where: { jobId: { startsWith: PREFIX } } });
  await prisma.socialPublishJob.deleteMany({ where: { id: { startsWith: PREFIX } } });
  await prisma.socialMediaAccount.update({ where: { id: ACCOUNT_ID }, data: { status: "CONNECTED" } });
});

afterAll(async () => {
  await cleanup();
});

describe("retryPublishJobAction", () => {
  it("re-queues a FAILED job: PENDING, lock re-acquired, attempt advanced, retry budget reset", async () => {
    await seedJob("ok");

    const result = await retryPublishJobAction({ jobId: PREFIX + "ok" });
    expect(result).toEqual({ success: true });

    const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "ok" } });
    expect(job.status).toBe("PENDING");
    expect(job.activeLockKey).toBe(`${RENDER_ID}_${ACCOUNT_ID}`);
    expect(job.currentAttemptNumber).toBe(3);
    expect(job.retryCount).toBe(0);
    expect(job.progress).toBe(0);
    expect(job.stage).toBe("PENDING_RETRY");
    expect(job.completedAt).toBeNull();
    expect(job.workerId).toBeNull();
    expect(job.leaseExpiresAt).toBeNull();
  });

  it("records an audit resolution row for the retry", async () => {
    await seedJob("audit");
    await retryPublishJobAction({ jobId: PREFIX + "audit" });

    const rows = await prisma.socialPublishResolution.findMany({ where: { jobId: PREFIX + "audit" } });
    expect(rows).toHaveLength(1);
    expect(rows[0].resolvedByAdminId).toBe(ADMIN_ID);
    expect(rows[0].resolutionType).toBe("CONFIRMED_NOT_PUBLISHED_RETRY");
    expect(rows[0].attemptNumberAtResolution).toBe(2);
  });

  it("refuses non-admin callers and leaves the job FAILED", async () => {
    await seedJob("authz");
    currentRole = "AGENT";

    const result = await retryPublishJobAction({ jobId: PREFIX + "authz" });
    expect(result.success).toBe(false);

    const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "authz" } });
    expect(job.status).toBe("FAILED");
    expect(job.activeLockKey).toBeNull();
  });

  it("rejects empty and unknown job ids", async () => {
    expect((await retryPublishJobAction({ jobId: "   " })).success).toBe(false);
    const unknown = await retryPublishJobAction({ jobId: PREFIX + "missing" });
    expect(unknown.success).toBe(false);
    expect(unknown.error).toMatch(/not found/i);
  });

  it.each(["PENDING", "PUBLISHED", "UNKNOWN_OUTCOME"] as const)(
    "refuses to retry a %s job",
    async (status) => {
      await seedJob("status-" + status, {
        status,
        activeLockKey: status === "PUBLISHED" ? null : `${RENDER_ID}_${ACCOUNT_ID}`,
      });

      const result = await retryPublishJobAction({ jobId: PREFIX + "status-" + status });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Only FAILED/);

      const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "status-" + status } });
      expect(job.status).toBe(status);
    }
  );

  it("refuses a second retry once the first has re-queued the job", async () => {
    await seedJob("twice");
    expect((await retryPublishJobAction({ jobId: PREFIX + "twice" })).success).toBe(true);

    const second = await retryPublishJobAction({ jobId: PREFIX + "twice" });
    expect(second.success).toBe(false);

    const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "twice" } });
    expect(job.currentAttemptNumber).toBe(3); // advanced once, not twice
  });

  it("refuses when another job already holds the lock for the same video and account", async () => {
    await seedJob("failed-old");
    await seedJob("active-new", { status: "PENDING", activeLockKey: `${RENDER_ID}_${ACCOUNT_ID}`, retryCount: 0, currentAttemptNumber: 1 });

    await expect(
      retryFailedPublishJob({ jobId: PREFIX + "failed-old", adminId: ADMIN_ID })
    ).rejects.toBeInstanceOf(PublishConcurrencyConflictError);

    const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "failed-old" } });
    expect(job.status).toBe("FAILED");
    expect(job.currentAttemptNumber).toBe(2);
    expect(await prisma.socialPublishResolution.count({ where: { jobId: PREFIX + "failed-old" } })).toBe(0);

    const viaAction = await retryPublishJobAction({ jobId: PREFIX + "failed-old" });
    expect(viaAction.success).toBe(false);
    expect(viaAction.error).toMatch(/already active/);
  });

  it("refuses when the social account is disconnected", async () => {
    await seedJob("disconnected");
    await prisma.socialMediaAccount.update({ where: { id: ACCOUNT_ID }, data: { status: "DISCONNECTED" } });

    const result = await retryPublishJobAction({ jobId: PREFIX + "disconnected" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/not connected/);
  });

  it("refuses when the admin does not own the connected account", async () => {
    await seedJob("owner");
    currentAdminId = OTHER_ADMIN_ID;

    const result = await retryPublishJobAction({ jobId: PREFIX + "owner" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/does not own/);
  });

  it("refuses when the render job or account reference was deleted", async () => {
    await seedJob("orphan", { renderJobId: null });
    const result = await retryPublishJobAction({ jobId: PREFIX + "orphan" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/no longer exists/);
  });

  it("lets a worker claim the retried job as a new attempt, then fail it again and release the lock", async () => {
    await seedJob("cycle", { retryCount: 3, currentAttemptNumber: 1 });
    await retryPublishJobAction({ jobId: PREFIX + "cycle" });

    // Claim by id so this test cannot pick up unrelated PENDING rows in a shared DB.
    const claimed = await claimPendingPublishJob("retry-test-worker", { jobId: PREFIX + "cycle" });
    expect(claimed?.job.id).toBe(PREFIX + "cycle");
    expect(claimed?.attempt.attemptNumber).toBe(2);

    const failedAgain = await failPublishAttempt({
      jobId: PREFIX + "cycle",
      attemptNumber: 2,
      workerId: "retry-test-worker",
      errorMessage: "boom again",
      isRetryable: false,
    });
    expect(failedAgain.status).toBe("FAILED");
    expect(failedAgain.activeLockKey).toBeNull();

    // And it can be retried once more.
    expect((await retryPublishJobAction({ jobId: PREFIX + "cycle" })).success).toBe(true);
  });

  it("gives a retried job its full automatic-retry budget again", async () => {
    await seedJob("budget", { retryCount: 3, currentAttemptNumber: 4 });
    await retryPublishJobAction({ jobId: PREFIX + "budget" });

    const claimed = await claimPendingPublishJob("retry-test-worker", { jobId: PREFIX + "budget" });
    expect(claimed).toBeTruthy();

    // A retryable error now sends it back to PENDING instead of straight to FAILED.
    const afterError = await failPublishAttempt({
      jobId: PREFIX + "budget",
      attemptNumber: claimed!.attempt.attemptNumber,
      workerId: "retry-test-worker",
      errorMessage: "transient",
      isRetryable: true,
    });
    expect(afterError.status).toBe("PENDING");
    expect(afterError.retryCount).toBe(1);
  });
});

describe("getLastAttemptErrors", () => {
  it("returns the newest attempt error per job and omits jobs without one", async () => {
    await seedJob("err-a");
    await seedJob("err-b");
    await prisma.socialPublishAttempt.create({
      data: { jobId: PREFIX + "err-a", attemptNumber: 1, workerId: "w", status: "FAILED", errorMessage: "first failure" },
    });
    await prisma.socialPublishAttempt.create({
      data: { jobId: PREFIX + "err-a", attemptNumber: 2, workerId: "w", status: "FAILED", errorMessage: "latest failure" },
    });

    const map = await getLastAttemptErrors([PREFIX + "err-a", PREFIX + "err-b"]);
    expect(map.get(PREFIX + "err-a")).toBe("latest failure");
    expect(map.has(PREFIX + "err-b")).toBe(false);
    expect((await getLastAttemptErrors([])).size).toBe(0);
  });
});
