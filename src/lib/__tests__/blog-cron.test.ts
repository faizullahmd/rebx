import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockVideoProjectFindMany,
  mockVideoProjectFindUnique,
  mockBlogPostFindMany,
  mockBlogPostFindUnique,
  mockBlogPostCreate,
  mockBlogPostUpdate,
  mockBlogPostUpdateMany,
  mockBlogGenerationLogFindFirst,
  mockBlogGenerationLogCreate,
  mockBlogGenerationLogUpdate,
  mockAdminAuditLogCreate,
  mockTransaction,
  mockDedicatedConnect,
  mockDedicatedQueryRaw,
  mockDedicatedDisconnect,
} = vi.hoisted(() => ({
  mockVideoProjectFindMany: vi.fn(),
  mockVideoProjectFindUnique: vi.fn(),
  mockBlogPostFindMany: vi.fn(),
  mockBlogPostFindUnique: vi.fn(),
  mockBlogPostCreate: vi.fn(),
  mockBlogPostUpdate: vi.fn(),
  mockBlogPostUpdateMany: vi.fn(),
  mockBlogGenerationLogFindFirst: vi.fn(),
  mockBlogGenerationLogCreate: vi.fn(),
  mockBlogGenerationLogUpdate: vi.fn(),
  mockAdminAuditLogCreate: vi.fn(),
  mockTransaction: vi.fn(),
  mockDedicatedConnect: vi.fn(),
  mockDedicatedQueryRaw: vi.fn(),
  mockDedicatedDisconnect: vi.fn(),
}));

vi.mock("@prisma/client", () => {
  class MockPrismaClient {
    $connect = mockDedicatedConnect;
    $queryRawUnsafe = mockDedicatedQueryRaw;
    $disconnect = mockDedicatedDisconnect;
  }
  return {
    PrismaClient: MockPrismaClient,
    Prisma: {
      PrismaClientKnownRequestError: class extends Error {
        code = "P2002";
      },
    },
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    videoProject: {
      findMany: mockVideoProjectFindMany,
      findUnique: mockVideoProjectFindUnique,
    },
    blogPost: {
      findMany: mockBlogPostFindMany,
      findUnique: mockBlogPostFindUnique,
      create: mockBlogPostCreate,
      update: mockBlogPostUpdate,
      updateMany: mockBlogPostUpdateMany,
    },
    blogGenerationLog: {
      findFirst: mockBlogGenerationLogFindFirst,
      create: mockBlogGenerationLogCreate,
      update: mockBlogGenerationLogUpdate,
    },
    adminAuditLog: {
      create: mockAdminAuditLogCreate,
    },
    $transaction: mockTransaction,
  },
}));

import { getIstDayWindow, runDailyBlogCron } from "@/lib/blog/daily-cron";
import { GET as getDailyBlogCronRoute } from "@/app/api/cron/daily-blog/route";

function makeLongArticle(words = 540): string {
  const sentence =
    "Indian homebuyers should verify RERA registration, carpet area, and builder track record before booking. ";
  return `## Guide\n\n${Array.from({ length: Math.ceil(words / 14) }, () => sentence.trim()).join(" ")}`;
}

function makeAiJson(): string {
  return JSON.stringify({
    title: "Daily Automated Real Estate Insight for Indian Buyers",
    seoTitle: "Real Estate Insight for Indian Buyers | REBX",
    metaDescription:
      "Learn practical tips on RERA verification, property pricing, and due diligence in India.",
    excerpt: "Educational real estate guide for buyers and brokers.",
    slug: "daily-real-estate-insight",
    category: "Buyer Guides",
    tags: ["RERA", "India"],
    keywords: ["RERA", "REBX"],
    content: makeLongArticle(560),
  });
}

function makeEligibleProject() {
  return {
    id: "proj_1",
    title: "RERA Guide Video",
    topic: "RERA",
    category: "buyer_guide",
    status: "APPROVED",
    summary: "Summary",
    approvedAt: new Date("2026-12-10T10:00:00.000Z"),
    scenes: [
      {
        id: "sc_1",
        order: 0,
        title: "Verify RERA",
        narration: "Check RERA portal.",
        onScreenText: "RERA",
        imagePrompt: "Modern apartment",
        imageUrl: "https://cdn.rebx.app/scenes/1.jpg",
        imagePath: null,
      },
    ],
    socialPublishJobs: [
      {
        id: "job_1",
        historicalPlatform: "INSTAGRAM",
        completedAt: new Date("2026-12-11T10:00:00.000Z"),
        contentSnapshot: {},
      },
    ],
    blogPost: null,
  };
}

describe("Phase 4 — Daily Blog Automation Cron (Hardened)", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, CRON_SECRET: "test-cron-secret-123" };

    mockDedicatedConnect.mockResolvedValue(undefined);
    mockDedicatedQueryRaw
      .mockResolvedValueOnce([{ acquired: 1 }])
      .mockResolvedValueOnce([{ released: 1 }]);
    mockDedicatedDisconnect.mockResolvedValue(undefined);

    mockBlogGenerationLogFindFirst.mockResolvedValue(null);
    mockBlogGenerationLogCreate.mockImplementation(async ({ data }) => ({
      id: "log_cron_1",
      ...data,
    }));
    mockBlogGenerationLogUpdate.mockResolvedValue({ id: "log_cron_1" });
    mockBlogPostFindMany.mockResolvedValue([]);
    mockBlogPostFindUnique.mockResolvedValue(null);
    mockBlogPostUpdateMany.mockResolvedValue({ count: 1 });
    mockAdminAuditLogCreate.mockResolvedValue({ id: "audit_1" });
    mockTransaction.mockImplementation(async (fn) =>
      fn({
        blogPost: {
          findUnique: mockBlogPostFindUnique,
          update: mockBlogPostUpdate,
          updateMany: mockBlogPostUpdateMany,
        },
        adminAuditLog: {
          create: mockAdminAuditLogCreate,
        },
      })
    );
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("enforces Bearer-only CRON_SECRET auth and rejects query-string and x-cron-secret", async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "production",
      CRON_SECRET: "prod-secret-xyz",
    };

    const missingRes = await getDailyBlogCronRoute(
      new NextRequest("https://rebx.app/api/cron/daily-blog")
    );
    expect(missingRes.status).toBe(401);

    const invalidRes = await getDailyBlogCronRoute(
      new NextRequest("https://rebx.app/api/cron/daily-blog", {
        headers: { authorization: "Bearer wrong-secret" },
      })
    );
    expect(invalidRes.status).toBe(401);

    const querySecretRes = await getDailyBlogCronRoute(
      new NextRequest("https://rebx.app/api/cron/daily-blog?secret=prod-secret-xyz")
    );
    expect(querySecretRes.status).toBe(401);

    const headerSecretRes = await getDailyBlogCronRoute(
      new NextRequest("https://rebx.app/api/cron/daily-blog", {
        headers: { "x-cron-secret": "prod-secret-xyz" },
      })
    );
    expect(headerSecretRes.status).toBe(401);

    mockVideoProjectFindMany.mockResolvedValue([]);
    const validRes = await getDailyBlogCronRoute(
      new NextRequest("https://rebx.app/api/cron/daily-blog", {
        headers: { authorization: "Bearer prod-secret-xyz" },
      })
    );
    expect(validRes.status).toBe(200);
    expect(mockDedicatedConnect).toHaveBeenCalledTimes(1);
    expect(mockDedicatedQueryRaw).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("GET_LOCK")
    );
    expect(mockDedicatedQueryRaw).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("RELEASE_LOCK")
    );
    expect(mockDedicatedDisconnect).toHaveBeenCalledTimes(1);
  });

  it("releases dedicated lock on both success and failure paths", async () => {
    const releaseSuccess = vi.fn().mockResolvedValue(undefined);
    mockVideoProjectFindMany.mockResolvedValueOnce([]);

    const ok = await runDailyBlogCron({
      acquireLockFn: async () => ({ acquired: true, release: releaseSuccess }),
    });
    expect(ok.success).toBe(true);
    expect(releaseSuccess).toHaveBeenCalledTimes(1);

    const releaseFailure = vi.fn().mockResolvedValue(undefined);
    mockBlogGenerationLogFindFirst.mockRejectedValueOnce(new Error("DB timeout"));

    await expect(
      runDailyBlogCron({
        acquireLockFn: async () => ({ acquired: true, release: releaseFailure }),
      })
    ).rejects.toThrow("DB timeout");
    expect(releaseFailure).toHaveBeenCalledTimes(1);
  });

  it("computes Asia/Kolkata day boundaries consistently regardless of UTC rollover", () => {
    const istWindow = getIstDayWindow(new Date("2026-12-17T18:40:00.000Z"));
    expect(istWindow.dayKey).toBe("2026-12-18");
    expect(istWindow.dayStartUtc.toISOString()).toBe("2026-12-17T18:30:00.000Z");
    expect(istWindow.dayEndUtc.toISOString()).toBe("2026-12-18T18:30:00.000Z");
  });

  it("generates at most one PENDING_REVIEW article per day and skips repeated same-day runs", async () => {
    mockVideoProjectFindMany.mockResolvedValue([makeEligibleProject()]);
    mockVideoProjectFindUnique.mockResolvedValue(makeEligibleProject());
    mockBlogPostCreate.mockResolvedValue({
      id: "blog_daily_1",
      slug: "daily-real-estate-insight",
      status: "PENDING_REVIEW",
    });

    const first = await runDailyBlogCron({
      now: new Date("2026-12-17T05:00:00.000Z"),
      acquireLockFn: async () => ({ acquired: true, release: async () => undefined }),
      generateArticleJsonFn: async () => makeAiJson(),
    });

    expect(first.success).toBe(true);
    expect(first.generation.status).toBe("CREATED");
    expect(mockBlogPostCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "PENDING_REVIEW" }),
      })
    );

    mockBlogGenerationLogFindFirst.mockResolvedValueOnce({
      id: "log_cron_1",
      blogPostId: "blog_daily_1",
    });
    const second = await runDailyBlogCron({
      now: new Date("2026-12-17T09:00:00.000Z"),
      acquireLockFn: async () => ({ acquired: true, release: async () => undefined }),
      generateArticleJsonFn: async () => makeAiJson(),
    });

    expect(second.success).toBe(true);
    expect(second.generation.status).toBe("SKIPPED");
    expect(second.generation.code).toBe("ALREADY_GENERATED_TODAY");
  });

  it("prevents cron execution when lock is already held or lock connection fails", async () => {
    const concurrent = await runDailyBlogCron({
      acquireLockFn: async () => ({ acquired: false, release: async () => undefined }),
    });

    expect(concurrent.lockAcquired).toBe(false);
    expect(concurrent.generation.status).toBe("SKIPPED");
    expect(concurrent.generation.code).toBe("CONCURRENT_RUN");
    expect(mockVideoProjectFindMany).not.toHaveBeenCalled();

    const lockError = await runDailyBlogCron({
      acquireLockFn: async () => {
        throw new Error("MySQL connection refused");
      },
    });
    expect(lockError.success).toBe(false);
    expect(lockError.lockAcquired).toBe(false);
    expect(lockError.generation.code).toBe("LOCK_ERROR");
    expect(mockVideoProjectFindMany).not.toHaveBeenCalled();
  });

  it("skips cleanly when no eligible source exists and allows retry after a failed run", async () => {
    mockVideoProjectFindMany.mockResolvedValueOnce([]);
    const noSource = await runDailyBlogCron({
      acquireLockFn: async () => ({ acquired: true, release: async () => undefined }),
    });
    expect(noSource.success).toBe(true);
    expect(noSource.generation.status).toBe("SKIPPED");
    expect(noSource.generation.code).toBe("NO_ELIGIBLE_SOURCE");

    mockVideoProjectFindMany.mockResolvedValueOnce([makeEligibleProject()]);
    mockVideoProjectFindUnique.mockResolvedValueOnce(makeEligibleProject());
    const failedRun = await runDailyBlogCron({
      acquireLockFn: async () => ({ acquired: true, release: async () => undefined }),
      generateArticleJsonFn: async () => "invalid json",
    });
    expect(failedRun.success).toBe(false);
    expect(failedRun.generation.status).toBe("FAILED");
  });

  it("publishes due SCHEDULED articles, isolates failures, logs audit history, and never publishes unapproved posts", async () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    mockBlogGenerationLogFindFirst.mockResolvedValue({
      id: "log_today",
      blogPostId: "blog_today",
    });

    mockBlogPostFindMany.mockResolvedValue([
      { id: "blog_due_bad" },
      { id: "blog_due_good" },
    ]);

    const goodScheduledPost = {
      id: "blog_due_good",
      slug: "good-scheduled-post",
      title: "Approved Scheduled Post Ready to Publish",
      seoTitle: "Approved Scheduled Post | REBX",
      metaDescription:
        "Valid meta description for an approved scheduled article in REBX.",
      content: makeLongArticle(520),
      status: "SCHEDULED",
      approvedAt: new Date("2026-12-16T10:00:00.000Z"),
      scheduledFor: new Date("2026-12-17T09:00:00.000Z"),
    };

    mockBlogPostFindUnique
      .mockResolvedValueOnce({
        id: "blog_due_bad",
        slug: "bad-post",
        title: "Unapproved Post",
        seoTitle: "Unapproved Post | REBX",
        metaDescription: "Description long enough for validation check in test suite.",
        content: makeLongArticle(500),
        status: "PENDING_REVIEW",
        approvedAt: null,
      })
      .mockResolvedValueOnce(goodScheduledPost)
      .mockResolvedValueOnce({
        ...goodScheduledPost,
        status: "PUBLISHED",
        publishedAt: now,
        scheduledFor: null,
      });

    mockBlogPostUpdateMany.mockResolvedValueOnce({ count: 1 });

    const res = await runDailyBlogCron({
      now,
      acquireLockFn: async () => ({ acquired: true, release: async () => undefined }),
    });

    expect(mockBlogPostFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: "SCHEDULED",
          scheduledFor: { lte: now },
        },
      })
    );
    expect(res.scheduled.checked).toBe(2);
    expect(res.scheduled.published).toBe(1);
    expect(res.scheduled.publishedIds).toEqual(["blog_due_good"]);
    expect(res.scheduled.failed).toBe(1);
    expect(res.scheduled.errors[0]?.blogPostId).toBe("blog_due_bad");
    expect(mockAdminAuditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: null,
          action: "BLOG_PUBLISHED",
          entityType: "BlogPost",
          entityId: "blog_due_good",
        }),
      })
    );
  });
});
