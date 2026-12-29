import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const {
  mockAuth,
  mockUserFindUnique,
  mockVideoProjectFindMany,
  mockVideoProjectFindUnique,
  mockBlogPostFindUnique,
  mockBlogPostCreate,
  mockBlogGenerationLogCreate,
  mockBlogGenerationLogUpdate,
  mockBlogGenerationLogFindUnique,
  mockBlogGenerationLogFindMany,
} = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockUserFindUnique: vi.fn(),
  mockVideoProjectFindMany: vi.fn(),
  mockVideoProjectFindUnique: vi.fn(),
  mockBlogPostFindUnique: vi.fn(),
  mockBlogPostCreate: vi.fn(),
  mockBlogGenerationLogCreate: vi.fn(),
  mockBlogGenerationLogUpdate: vi.fn(),
  mockBlogGenerationLogFindUnique: vi.fn(),
  mockBlogGenerationLogFindMany: vi.fn(),
}));

vi.mock("@/auth", () => ({
  auth: mockAuth,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: mockUserFindUnique },
    videoProject: {
      findMany: mockVideoProjectFindMany,
      findUnique: mockVideoProjectFindUnique,
    },
    blogPost: {
      findUnique: mockBlogPostFindUnique,
      create: mockBlogPostCreate,
    },
    blogGenerationLog: {
      create: mockBlogGenerationLogCreate,
      update: mockBlogGenerationLogUpdate,
      findUnique: mockBlogGenerationLogFindUnique,
      findMany: mockBlogGenerationLogFindMany,
    },
  },
}));

import {
  generatedBlogArticleSchema,
  validateArticleStructure,
} from "@/lib/blog/schemas";
import {
  findEligibleBlogSourceProjects,
  getEligibleBlogSourceProjectById,
} from "@/lib/blog/sources";
import {
  resolveAndPrepareBlogImages,
  selectReusableSceneImages,
} from "@/lib/blog/images";
import {
  generateBlogArticleFromProject,
  retryFailedBlogGeneration,
} from "@/lib/blog/generator";
import { GET as getEligibleRoute } from "@/app/api/admin/blog/eligible/route";
import { POST as postGenerateRoute } from "@/app/api/admin/blog/generate/route";

function makeLongArticleContent(wordCountTarget = 620): string {
  const sentence =
    "Indian homebuyers evaluating residential properties should verify RERA registration, builder track record, carpet area ratios, and neighborhood infrastructure before signing an agreement. ";
  const wordsPerSentence = sentence.trim().split(/\s+/).length;
  const repeat = Math.ceil((wordCountTarget - 40) / wordsPerSentence);
  const body = Array.from({ length: repeat }, () => sentence.trim()).join(" ");

  return [
    "## Understanding Property Valuation in Indian Metro Cities",
    "",
    body,
    "",
    "## Practical Tips for Homebuyers and Brokers",
    "",
    "Compare recent registered transactions and [Explore verified listings](/listings) or [Watch property videos](/videos) on REBX before shortlisting.",
    "",
    "## Conclusion",
    "",
    "A disciplined checklist protects buyers from hidden costs and ensures smoother negotiations.",
  ].join("\n");
}

function makeValidAiJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    title: "How Smart Homebuyers Evaluate RERA Projects in India",
    seoTitle: "Evaluate RERA Projects in India | REBX Guide",
    metaDescription:
      "Learn practical steps Indian homebuyers and brokers use to verify RERA projects, carpet area, and fair pricing.",
    excerpt:
      "A practical 5-minute guide explaining how to evaluate RERA-registered residential projects in India.",
    slug: "evaluate-rera-projects-india",
    category: "Buyer Guides",
    tags: ["RERA", "Homebuyers", "Indian Real Estate"],
    keywords: ["RERA verification", "carpet area", "REBX"],
    content: makeLongArticleContent(640),
    imagePrompt: "Modern sunlit apartment building in Bengaluru India",
    ...overrides,
  });
}

function makeEligibleProject(overrides: Record<string, unknown> = {}) {
  return {
    id: "proj_1",
    title: "RERA Checklist for First-Time Buyers",
    topic: "RERA verification",
    category: "buyer_guide",
    status: "APPROVED",
    summary: "Key checks before booking a flat.",
    approvedAt: new Date("2026-12-10T10:00:00.000Z"),
    scenes: [
      {
        id: "sc_1",
        order: 0,
        title: "Verify RERA ID",
        narration: "Always verify the project RERA ID on the state portal.",
        onScreenText: "Check RERA ID",
        imagePrompt: "Modern apartment facade in Hyderabad",
        imageUrl: "https://cdn.rebx.app/scenes/rera.jpg",
        imagePath: null,
      },
      {
        id: "sc_2",
        order: 1,
        title: "Duplicate URL Scene",
        narration: "Check carpet area carefully.",
        onScreenText: "Carpet Area",
        imagePrompt: "Living room interior",
        imageUrl: "https://cdn.rebx.app/scenes/rera.jpg",
        imagePath: null,
      },
    ],
    socialPublishJobs: [
      {
        id: "job_pub_1",
        historicalPlatform: "INSTAGRAM",
        completedAt: new Date("2026-12-11T10:00:00.000Z"),
        contentSnapshot: { caption: "RERA tips" },
      },
    ],
    blogPost: null,
    ...overrides,
  };
}

describe("Phase 2 — AI Blog Article Generation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBlogPostFindUnique.mockResolvedValue(null);
    mockBlogGenerationLogCreate.mockImplementation(async ({ data }) => ({
      id: "log_1",
      ...data,
    }));
    mockBlogGenerationLogUpdate.mockResolvedValue({ id: "log_1" });
    mockBlogGenerationLogFindMany.mockResolvedValue([]);
  });

  it("queries only APPROVED VideoProjects with PUBLISHED non-deleted SocialPublishJobs and no BlogPost", async () => {
    mockVideoProjectFindMany.mockResolvedValue([makeEligibleProject()]);
    const items = await findEligibleBlogSourceProjects(5);

    expect(items).toHaveLength(1);
    expect(mockVideoProjectFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: "APPROVED",
          blogPost: { is: null },
          socialPublishJobs: {
            some: {
              status: "PUBLISHED",
              isDeleted: false,
            },
          },
        },
      })
    );
  });

  it("rejects ineligible projects (not APPROVED, no PUBLISHED social job, or duplicate BlogPost)", async () => {
    mockVideoProjectFindUnique.mockResolvedValueOnce(
      makeEligibleProject({ status: "DRAFT" })
    );
    const notApproved = await getEligibleBlogSourceProjectById("proj_1");
    expect(notApproved.ok).toBe(false);
    if (!notApproved.ok) expect(notApproved.code).toBe("NOT_APPROVED");

    mockVideoProjectFindUnique.mockResolvedValueOnce(
      makeEligibleProject({ socialPublishJobs: [] })
    );
    const noSocial = await getEligibleBlogSourceProjectById("proj_1");
    expect(noSocial.ok).toBe(false);
    if (!noSocial.ok) expect(noSocial.code).toBe("NO_PUBLISHED_SOCIAL_JOB");

    mockVideoProjectFindUnique.mockResolvedValueOnce(
      makeEligibleProject({
        blogPost: { id: "blog_existing", slug: "existing", status: "PENDING_REVIEW" },
      })
    );
    const duplicate = await getEligibleBlogSourceProjectById("proj_1");
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.code).toBe("DUPLICATE_BLOG");
  });

  it("validates AI response schema and article structure", () => {
    const valid = generatedBlogArticleSchema.safeParse(JSON.parse(makeValidAiJson()));
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(validateArticleStructure(valid.data).valid).toBe(true);
    }

    const tooShort = generatedBlogArticleSchema.safeParse(
      JSON.parse(makeValidAiJson({ content: "## Heading\n\nToo short." }))
    );
    expect(tooShort.success).toBe(false);
  });

  it("reuses unique public scene images and skips admin-only image routes, falling back to Gemini + Spaces", async () => {
    const reused = selectReusableSceneImages(
      [
        {
          title: "Private Admin Image",
          imageUrl: "/api/admin/video-studio/image/secret.png",
          imagePath: null,
          imagePrompt: "prompt",
        },
        {
          title: "Public CDN Image",
          imageUrl: "https://cdn.rebx.app/scenes/a.jpg",
          imagePath: null,
          imagePrompt: "prompt",
        },
        {
          title: "Duplicate Public CDN Image",
          imageUrl: "https://cdn.rebx.app/scenes/a.jpg",
          imagePath: null,
          imagePrompt: "prompt",
        },
      ],
      "Test Title"
    );
    expect(reused).toHaveLength(1);
    expect(reused[0].url).toBe("https://cdn.rebx.app/scenes/a.jpg");

    const mockGenImage = vi.fn().mockResolvedValue({
      bytes: Buffer.from("pngdata"),
      mimeType: "image/png",
    });
    const mockUpload = vi
      .fn()
      .mockResolvedValue("https://cdn.rebx.app/blog/generated/proj_1.png");

    const fallbackResult = await resolveAndPrepareBlogImages({
      projectId: "proj_1",
      articleTitle: "Test Article",
      scenes: [
        {
          title: "Admin-only",
          imageUrl: "/api/admin/video-studio/image/private.png",
          imagePath: null,
          imagePrompt: "Modern apartment in Pune",
        },
      ],
      generateImageFn: mockGenImage,
      uploadImageFn: mockUpload,
    });

    expect(mockGenImage).toHaveBeenCalledTimes(1);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(fallbackResult.coverImageUrl).toBe(
      "https://cdn.rebx.app/blog/generated/proj_1.png"
    );
    expect(fallbackResult.images[0]?.source).toBe("gemini_generated");
  });

  it("generates and saves article strictly as PENDING_REVIEW", async () => {
    mockVideoProjectFindUnique.mockResolvedValue(makeEligibleProject());
    mockBlogPostCreate.mockImplementation(async ({ data }) => ({
      id: "blog_new_1",
      slug: data.slug,
      status: data.status,
    }));

    const result = await generateBlogArticleFromProject({
      projectId: "proj_1",
      generateArticleJsonFn: async () => makeValidAiJson(),
    });

    expect(result.status).toBe("CREATED");
    expect(result.blogPostId).toBe("blog_new_1");
    expect(mockBlogPostCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PENDING_REVIEW",
          sourceProjectId: "proj_1",
          sourceSocialJobId: "job_pub_1",
        }),
      })
    );
    expect(mockBlogGenerationLogUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SUCCESS" }),
      })
    );
  });

  it("handles P2002 unique-constraint race conditions safely without creating duplicates", async () => {
    mockVideoProjectFindUnique.mockResolvedValue(makeEligibleProject());
    mockBlogPostCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "6.19.3",
      })
    );

    const result = await generateBlogArticleFromProject({
      projectId: "proj_1",
      generateArticleJsonFn: async () => makeValidAiJson(),
    });

    expect(result.status).toBe("SKIPPED");
    expect(result.code).toBe("DUPLICATE_BLOG");
  });

  it("records FAILED status on AI error and supports safe retry with incremented attemptNumber", async () => {
    mockVideoProjectFindUnique.mockResolvedValue(makeEligibleProject());

    const failed = await generateBlogArticleFromProject({
      projectId: "proj_1",
      generateArticleJsonFn: async () => "not valid json",
    });

    expect(failed.status).toBe("FAILED");
    expect(mockBlogGenerationLogUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "FAILED" }),
      })
    );

    mockBlogGenerationLogFindUnique.mockResolvedValue({
      id: "log_failed_1",
      status: "FAILED",
      sourceProjectId: "proj_1",
      attemptNumber: 1,
    });
    mockBlogPostCreate.mockResolvedValue({
      id: "blog_retry_1",
      slug: "evaluate-rera-projects-india",
      status: "PENDING_REVIEW",
    });

    const retried = await retryFailedBlogGeneration({
      logId: "log_failed_1",
      generateArticleJsonFn: async () => makeValidAiJson(),
    });

    expect(retried.status).toBe("CREATED");
    expect(mockBlogGenerationLogCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          attemptNumber: 2,
          sourceProjectId: "proj_1",
        }),
      })
    );
  });

  it("enforces ADMIN-only authorization on /api/admin/blog/eligible and /api/admin/blog/generate", async () => {
    mockAuth.mockResolvedValueOnce(null);
    const unauthRes = await getEligibleRoute(
      new Request("http://localhost:3000/api/admin/blog/eligible")
    );
    expect(unauthRes.status).toBe(401);

    mockAuth.mockResolvedValueOnce({ user: { id: "2001" } });
    mockUserFindUnique.mockResolvedValueOnce({ id: 2001, role: "AGENT" });
    const forbiddenRes = await postGenerateRoute(
      new Request("http://localhost:3000/api/admin/blog/generate", {
        method: "POST",
        body: JSON.stringify({ projectId: "proj_1" }),
      })
    );
    expect(forbiddenRes.status).toBe(403);
  });
});
