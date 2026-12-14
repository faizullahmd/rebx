import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const ADMIN_ID = 941001;
let currentRole: "ADMIN" | "AGENT" = "ADMIN";

vi.mock("@/lib/session", () => ({
  requireRole: vi.fn(async (role: string) => {
    if (currentRole !== role) throw new Error("Unauthorized");
    return { id: 941001, name: "Cancel Test Admin", email: "cancel-admin@rebx.test", role };
  }),
}));

import { prisma } from "@/lib/prisma";
import { cancelPublishJob, claimPendingPublishJob } from "@/lib/data/social-publishing";
import { cancelPublishJobAction } from "@/lib/actions/social-publishing";

const PREFIX = "cancel-test-";

async function cleanup() {
  await prisma.socialPublishAttempt.deleteMany({ where: { jobId: { startsWith: PREFIX } } });
  await prisma.socialPublishJob.deleteMany({ where: { id: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { id: ADMIN_ID } });
}

async function seedJob(id: string, status: "PENDING" | "PUBLISHED" | "FAILED" = "PENDING") {
  return prisma.socialPublishJob.create({
    data: {
      id: PREFIX + id,
      publishRequestId: PREFIX + "req-" + id,
      activeLockKey: PREFIX + "lock-" + id,
      contentHash: "hash",
      historicalPlatform: "YOUTUBE",
      historicalAccountName: "Test Channel",
      historicalProjectTitle: "Cancel Test Project",
      contentSnapshot: {},
      status,
      stage: "QUEUED",
    },
  });
}

beforeAll(async () => {
  await cleanup();
  await prisma.user.create({
    data: { id: ADMIN_ID, name: "Cancel Test Admin", email: "cancel-admin@rebx.test", passwordHash: "x", role: "ADMIN" },
  });
});

beforeEach(() => {
  currentRole = "ADMIN";
});

afterAll(async () => {
  await cleanup();
});

describe("cancelPublishJobAction", () => {
  it("cancels a PENDING job, releases its lock and records the stage", async () => {
    await seedJob("ok");
    const res = await cancelPublishJobAction({ jobId: PREFIX + "ok" });
    expect(res).toEqual({ success: true });

    const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "ok" } });
    expect(job.status).toBe("CANCELLED");
    expect(job.activeLockKey).toBeNull();
    expect(job.stage).toBe("CANCELLED_BY_ADMIN");
    expect(job.completedAt).toBeInstanceOf(Date);
  });

  it("refuses non-admin callers and leaves the job untouched", async () => {
    await seedJob("agent");
    currentRole = "AGENT";
    const res = await cancelPublishJobAction({ jobId: PREFIX + "agent" });
    expect(res.success).toBe(false);

    const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "agent" } });
    expect(job.status).toBe("PENDING");
  });

  it("rejects an empty job id and an unknown job", async () => {
    expect((await cancelPublishJobAction({ jobId: "  " })).success).toBe(false);
    const res = await cancelPublishJobAction({ jobId: PREFIX + "does-not-exist" });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not found/i);
  });

  it("refuses to cancel PUBLISHED or FAILED jobs", async () => {
    await seedJob("done", "PUBLISHED");
    await seedJob("failed", "FAILED");
    for (const id of ["done", "failed"]) {
      const res = await cancelPublishJobAction({ jobId: PREFIX + id });
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/only permitted when status is PENDING/);
    }
    const done = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "done" } });
    expect(done.status).toBe("PUBLISHED");
  });

  it("cannot cancel the same job twice", async () => {
    await seedJob("twice");
    expect((await cancelPublishJobAction({ jobId: PREFIX + "twice" })).success).toBe(true);
    expect((await cancelPublishJobAction({ jobId: PREFIX + "twice" })).success).toBe(false);
  });
});

describe("cancel vs worker claim", () => {
  it("does not cancel a job a worker has already claimed", async () => {
    await seedJob("claimed");
    const claimed = await claimPendingPublishJob("worker-a", { jobId: PREFIX + "claimed" });
    expect(claimed).not.toBeNull();

    const res = await cancelPublishJobAction({ jobId: PREFIX + "claimed" });
    expect(res.success).toBe(false);

    const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id: PREFIX + "claimed" } });
    expect(job.status).toBe("CLAIMED");
    expect(job.workerId).toBe("worker-a");
  });

  it("when cancel and claim race, exactly one wins and the job state is consistent", async () => {
    for (let i = 0; i < 8; i++) {
      const id = PREFIX + "race-" + i;
      await seedJob("race-" + i);

      const [cancelRes, claimRes] = await Promise.allSettled([
        cancelPublishJob({ jobId: id, adminId: ADMIN_ID }),
        claimPendingPublishJob("worker-race", { jobId: id }),
      ]);

      const job = await prisma.socialPublishJob.findUniqueOrThrow({ where: { id } });
      const attempts = await prisma.socialPublishAttempt.count({ where: { jobId: id } });
      const cancelled = cancelRes.status === "fulfilled";
      const claimed = claimRes.status === "fulfilled" && claimRes.value !== null;

      // Never both: a cancelled job must not also be held by a worker.
      expect(cancelled && claimed).toBe(false);
      if (job.status === "CANCELLED") {
        expect(attempts).toBe(0);
        expect(job.workerId).toBeNull();
      } else {
        expect(job.status).toBe("CLAIMED");
        expect(job.workerId).toBe("worker-race");
      }
    }
  });
});
