import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAuth,
  mockUserFindUnique,
  mockBlogPostFindUnique,
  mockBlogPostUpdate,
  mockBlogPostUpdateMany,
  mockBlogGenerationLogCreate,
  mockBlogGenerationLogUpdate,
  mockAdminAuditLogCreate,
  mockTransaction,
} = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockUserFindUnique: vi.fn(),
  mockBlogPostFindUnique: vi.fn(),
  mockBlogPostUpdate: vi.fn(),
  mockBlogPostUpdateMany: vi.fn(),
  mockBlogGenerationLogCreate: vi.fn(),
  mockBlogGenerationLogUpdate: vi.fn(),
  mockAdminAuditLogCreate: vi.fn(),
  mockTransaction: vi.fn(),
}));

vi.mock("@/auth", () => ({
  auth: mockAuth,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: mockUserFindUnique },
    blogPost: {
      findUnique: mockBlogPostFindUnique,
      update: mockBlogPostUpdate,
      updateMany: mockBlogPostUpdateMany,
    },
    blogGenerationLog: {
      create: mockBlogGenerationLogCreate,
      update: mockBlogGenerationLogUpdate,
    },
    adminAuditLog: {
      create: mockAdminAuditLogCreate,
    },
    $transaction: mockTransaction,
  },
}));

import {
  approveAdminBlogPost,
  BlogAdminError,
  cancelScheduleAdminBlogPost,
  publishAdminBlogPost,
  regenerateAdminBlogPost,
  rejectAdminBlogPost,
  scheduleAdminBlogPost,
  updateAdminBlogPost,
} from "@/lib/blog/admin";
import { GET as getAdminBlogList } from "@/app/api/admin/blog/route";
import { POST as postApprove } from "@/app/api/admin/blog/[id]/approve/route";
import { POST as postPublish } from "@/app/api/admin/blog/[id]/publish/route";
import { POST as postReject } from "@/app/api/admin/blog/[id]/reject/route";
import {
  DELETE as deleteSchedule,
  POST as postSchedule,
} from "@/app/api/admin/blog/[id]/schedule/route";

const ADMIN_ACTOR = { id: 1, email: "admin@rebx.dev", role: "ADMIN" as const };

function makeLongMarkdown(words = 500): string {
  const sentence =
    "Homebuyers in India should verify RERA registration, carpet area, and builder track record carefully. ";
  const repeat = Math.ceil(words / 14);
  return `## Key Checks\n\n${Array.from({ length: repeat }, () => sentence.trim()).join(" ")}`;
}

function makePost(overrides: Record<string, unknown> = {}) {
  const now = new Date("2026-12-17T10:00:00.000Z");
  return {
    id: "blog_1",
    slug: "rera-guide-india",
    title: "Complete RERA Verification Guide for Indian Buyers",
    seoTitle: "Complete RERA Verification Guide | REBX",
    metaDescription:
      "Step-by-step guide to checking RERA registration, carpet area, and project timelines in India.",
    excerpt: "Learn how to verify RERA details before booking a property.",
    content: makeLongMarkdown(520),
    coverImageUrl: "https://cdn.rebx.app/blog/rera.jpg",
    images: [{ url: "https://cdn.rebx.app/blog/rera.jpg", alt: "RERA" }],
    tags: ["RERA", "Buyers"],
    readingTimeMinutes: 4,
    wordCount: 520,
    status: "PENDING_REVIEW",
    sourceProjectId: "proj_1",
    sourceSocialJobId: "job_1",
    sourceSnapshot: { category: "Buyer Guides", keywords: ["RERA"] },
    approvedById: null,
    approvedAt: null,
    rejectedAt: null,
    rejectionReason: null,
    scheduledFor: null,
    publishedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Phase 3 — Admin Blog Management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (fn) =>
      fn({
        blogPost: {
          findUnique: mockBlogPostFindUnique,
          update: mockBlogPostUpdate,
          updateMany: mockBlogPostUpdateMany,
        },
        blogGenerationLog: {
          update: mockBlogGenerationLogUpdate,
        },
        adminAuditLog: {
          create: mockAdminAuditLogCreate,
        },
      })
    );
    mockBlogPostUpdateMany.mockResolvedValue({ count: 1 });
    mockBlogPostUpdate.mockImplementation(async ({ where, data }) => ({
      ...makePost(),
      id: where.id,
      ...data,
    }));
    mockAdminAuditLogCreate.mockResolvedValue({ id: "audit_1" });
    mockBlogGenerationLogCreate.mockResolvedValue({ id: "log_1" });
    mockBlogGenerationLogUpdate.mockResolvedValue({ id: "log_1" });
  });

  it("blocks unauthenticated and non-ADMIN users across admin blog endpoints", async () => {
    mockAuth.mockResolvedValueOnce(null);
    const r1 = await getAdminBlogList(new Request("http://localhost:3000/api/admin/blog"));
    expect(r1.status).toBe(401);

    mockAuth.mockResolvedValueOnce({ user: { id: "2001" } });
    mockUserFindUnique.mockResolvedValueOnce({
      id: 2001,
      email: "agent@rebx.dev",
      role: "AGENT",
    });
    const r2 = await postApprove(
      new Request("http://localhost:3000/api/admin/blog/blog_1/approve", { method: "POST" }),
      { params: Promise.resolve({ id: "blog_1" }) }
    );
    expect(r2.status).toBe(403);
  });

  it("edits article fields, recalculates wordCount, and records audit log", async () => {
    mockBlogPostFindUnique.mockResolvedValue(makePost());
    const updated = await updateAdminBlogPost(
      "blog_1",
      {
        title: "Updated RERA Guide for Indian Homebuyers",
        seoTitle: "Updated RERA Guide | REBX",
        metaDescription:
          "Updated meta description explaining RERA checks and carpet area rules clearly.",
        excerpt: "Updated excerpt for the guide.",
        content: makeLongMarkdown(560),
        tags: ["RERA", "Guides"],
        keywords: ["RERA", "Carpet Area"],
        category: "Legal & RERA",
      },
      ADMIN_ACTOR
    );

    expect(updated.title).toBe("Updated RERA Guide for Indian Homebuyers");
    expect(updated.wordCount).toBeGreaterThanOrEqual(500);
    expect(mockAdminAuditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "BLOG_EDITED",
          entityType: "BlogPost",
          entityId: "blog_1",
        }),
      })
    );
  });

  it("approves and rejects articles with required rejection reason", async () => {
    mockBlogPostFindUnique.mockResolvedValue(makePost({ status: "PENDING_REVIEW" }));
    const approved = await approveAdminBlogPost("blog_1", ADMIN_ACTOR);
    expect(approved.status).toBe("APPROVED");
    expect(approved.approvedById).toBe(1);

    await expect(
      rejectAdminBlogPost("blog_1", "no", ADMIN_ACTOR)
    ).rejects.toBeInstanceOf(BlogAdminError);

    const rejected = await rejectAdminBlogPost(
      "blog_1",
      "Needs more concrete Mumbai/Bengaluru examples.",
      ADMIN_ACTOR
    );
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.rejectionReason).toContain("Mumbai/Bengaluru");
  });

  it("prevents publishing or scheduling before admin approval", async () => {
    mockBlogPostFindUnique.mockResolvedValue(makePost({ status: "PENDING_REVIEW" }));
    await expect(publishAdminBlogPost("blog_1", ADMIN_ACTOR)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
    await expect(
      scheduleAdminBlogPost(
        "blog_1",
        new Date(Date.now() + 3600_000).toISOString(),
        ADMIN_ACTOR
      )
    ).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });

    mockBlogPostFindUnique.mockResolvedValue(makePost({ status: "REJECTED" }));
    await expect(publishAdminBlogPost("blog_1", ADMIN_ACTOR)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
  });

  it("publishes approved articles immediately and rejects duplicate publish", async () => {
    const approvedPost = makePost({
      status: "APPROVED",
      approvedAt: new Date("2026-12-17T10:00:00.000Z"),
    });
    mockBlogPostFindUnique
      .mockResolvedValueOnce(approvedPost)
      .mockResolvedValueOnce({ ...approvedPost, status: "PUBLISHED" });
    mockBlogPostUpdateMany.mockResolvedValueOnce({ count: 1 });

    const published = await publishAdminBlogPost("blog_1", ADMIN_ACTOR);
    expect(published.status).toBe("PUBLISHED");
    expect(mockBlogPostUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "blog_1",
          status: { in: ["APPROVED", "SCHEDULED"] },
          approvedAt: { not: null },
        },
      })
    );

    mockBlogPostFindUnique.mockResolvedValueOnce(makePost({ status: "PUBLISHED" }));
    await expect(publishAdminBlogPost("blog_1", ADMIN_ACTOR)).rejects.toMatchObject({
      code: "ALREADY_PUBLISHED",
    });
  });

  it("prevents simultaneous publishing requests from both publishing or creating two audit records", async () => {
    const approvedPost = makePost({
      status: "SCHEDULED",
      approvedAt: new Date("2026-12-17T10:00:00.000Z"),
      scheduledFor: new Date("2026-12-17T11:00:00.000Z"),
    });
    mockBlogPostFindUnique
      .mockResolvedValueOnce(approvedPost)
      .mockResolvedValueOnce(approvedPost)
      .mockResolvedValueOnce({ ...approvedPost, status: "PUBLISHED" });

    mockBlogPostUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const [first, second] = await Promise.allSettled([
      publishAdminBlogPost("blog_1", ADMIN_ACTOR),
      publishAdminBlogPost("blog_1", null),
    ]);

    expect(first.status).toBe("fulfilled");
    expect(second.status).toBe("rejected");
    if (second.status === "rejected") {
      expect(second.reason).toMatchObject({ statusCode: 409, code: "ALREADY_PUBLISHED" });
    }
    expect(mockAdminAuditLogCreate).toHaveBeenCalledTimes(1);
  });

  it("schedules, reschedules, and cancels scheduled publication cleanly", async () => {
    const future1 = new Date(Date.now() + 86_400_000).toISOString();
    const future2 = new Date(Date.now() + 172_800_000).toISOString();

    mockBlogPostFindUnique.mockResolvedValueOnce(makePost({ status: "APPROVED" }));
    const scheduled = await scheduleAdminBlogPost("blog_1", future1, ADMIN_ACTOR);
    expect(scheduled.status).toBe("SCHEDULED");

    mockBlogPostFindUnique.mockResolvedValueOnce(makePost({ status: "SCHEDULED" }));
    const rescheduled = await scheduleAdminBlogPost("blog_1", future2, ADMIN_ACTOR);
    expect(rescheduled.status).toBe("SCHEDULED");

    // Past date rejected via API route schema
    mockAuth.mockResolvedValue({ user: { id: "1" } });
    mockUserFindUnique.mockResolvedValue(ADMIN_ACTOR);
    const pastRes = await postSchedule(
      new Request("http://localhost:3000/api/admin/blog/blog_1/schedule", {
        method: "POST",
        body: JSON.stringify({ scheduledFor: "2020-01-01T00:00:00.000Z" }),
      }),
      { params: Promise.resolve({ id: "blog_1" }) }
    );
    expect(pastRes.status).toBe(400);

    mockBlogPostFindUnique.mockResolvedValueOnce(makePost({ status: "SCHEDULED" }));
    const cancelRes = await deleteSchedule(
      new Request("http://localhost:3000/api/admin/blog/blog_1/schedule", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "blog_1" }) }
    );
    expect(cancelRes.status).toBe(200);
    const cancelJson = await cancelRes.json();
    expect(cancelJson.data.status).toBe("APPROVED");

    mockBlogPostFindUnique.mockResolvedValueOnce(makePost({ status: "APPROVED" }));
    await expect(cancelScheduleAdminBlogPost("blog_1", ADMIN_ACTOR)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });
  });

  it("regenerates an existing article in place as PENDING_REVIEW without duplicating BlogPost", async () => {
    mockBlogPostFindUnique.mockResolvedValue({
      ...makePost({ status: "REJECTED", rejectionReason: "Too short" }),
      sourceProject: {
        id: "proj_1",
        title: "RERA Guide",
        category: "buyer_guide",
        scenes: [
          {
            id: "sc_1",
            title: "Verify RERA",
            narration: "Check state RERA website.",
            onScreenText: "RERA",
            imagePrompt: "Modern apartment",
            imageUrl: "https://cdn.rebx.app/scenes/1.jpg",
            imagePath: null,
          },
        ],
      },
    });

    const regenerated = await regenerateAdminBlogPost({
      postId: "blog_1",
      actor: ADMIN_ACTOR,
      generateArticleJsonFn: async () =>
        JSON.stringify({
          title: "Regenerated Complete RERA Guide for Indian Homebuyers",
          seoTitle: "Regenerated RERA Guide | REBX",
          metaDescription:
            "Freshly regenerated educational guide on RERA verification and carpet area in India.",
          excerpt: "Fresh guide for Indian buyers.",
          category: "Buyer Guides",
          tags: ["RERA", "India"],
          keywords: ["RERA", "REBX"],
          content: makeLongMarkdown(580),
        }),
    });

    expect(regenerated.status).toBe("PENDING_REVIEW");
    expect(regenerated.rejectionReason).toBeNull();
    expect(mockBlogPostUpdate).toHaveBeenCalledTimes(1);
    expect(mockAdminAuditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "BLOG_REGENERATED" }),
      })
    );
  });

  it("validates reject and publish HTTP endpoints cleanly", async () => {
    mockAuth.mockResolvedValue({ user: { id: "1" } });
    mockUserFindUnique.mockResolvedValue(ADMIN_ACTOR);

    const badReject = await postReject(
      new Request("http://localhost:3000/api/admin/blog/blog_1/reject", {
        method: "POST",
        body: JSON.stringify({ reason: "no" }),
      }),
      { params: Promise.resolve({ id: "blog_1" }) }
    );
    expect(badReject.status).toBe(400);

    const approvedPost = makePost({
      status: "APPROVED",
      approvedAt: new Date("2026-12-17T10:00:00.000Z"),
    });
    mockBlogPostFindUnique
      .mockResolvedValueOnce(approvedPost)
      .mockResolvedValueOnce({ ...approvedPost, status: "PUBLISHED" });
    mockBlogPostUpdateMany.mockResolvedValueOnce({ count: 1 });
    const okPublish = await postPublish(
      new Request("http://localhost:3000/api/admin/blog/blog_1/publish", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "blog_1" }) }
    );
    expect(okPublish.status).toBe(200);
  });

  it("prevents re-approving an already SCHEDULED article", async () => {
    mockBlogPostFindUnique.mockResolvedValueOnce(
      makePost({
        status: "SCHEDULED",
        approvedAt: new Date("2026-12-17T10:00:00.000Z"),
        scheduledFor: new Date("2026-12-28T10:00:00.000Z"),
      })
    );

    await expect(
      approveAdminBlogPost("blog_1", ADMIN_ACTOR)
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "INVALID_TRANSITION",
    });
  });
});
