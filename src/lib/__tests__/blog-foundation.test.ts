import { describe, expect, it } from "vitest";
import type { BlogPost, BlogPostStatus } from "@prisma/client";
import {
  parseBlogImages,
  parseBlogTags,
  toPublicBlogDetail,
  toPublicBlogSummary,
} from "@/lib/data/blog";

function makeBlogPost(overrides: Partial<BlogPost> = {}): BlogPost {
  const now = new Date("2026-12-17T10:00:00.000Z");
  return {
    id: "blog_1",
    slug: "smart-homes-india-guide",
    title: "Smart Homes in India: Buyer Guide",
    seoTitle: "Smart Homes in India: Buyer Guide | REBX",
    metaDescription: "Learn how smart home automation impacts Indian real estate value.",
    excerpt: "A practical guide for buyers and brokers evaluating smart homes.",
    content: "## Introduction\n\nSmart home adoption is growing rapidly across Indian metros.",
    coverImageUrl: "https://cdn.rebx.app/blog/cover.jpg",
    images: [{ url: "https://cdn.rebx.app/blog/cover.jpg", alt: "Smart home" }],
    tags: ["Smart Homes", "Real Estate India"],
    readingTimeMinutes: 5,
    wordCount: 680,
    status: "PUBLISHED",
    sourceProjectId: "proj_1",
    sourceSocialJobId: "job_1",
    sourceSnapshot: { internalSecret: "do-not-expose" },
    approvedById: 1001,
    approvedAt: now,
    rejectedAt: null,
    rejectionReason: "Internal note",
    scheduledFor: null,
    publishedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Blog Phase 1 public serialization & visibility guards", () => {
  const nonPublicStatuses: BlogPostStatus[] = [
    "PENDING_REVIEW",
    "APPROVED",
    "SCHEDULED",
    "REJECTED",
  ];

  it.each(nonPublicStatuses)(
    "blocks %s articles from public summary and detail output",
    (status) => {
      const post = makeBlogPost({ status });
      expect(toPublicBlogSummary(post)).toBeNull();
      expect(toPublicBlogDetail(post)).toBeNull();
    }
  );

  it("blocks PUBLISHED articles missing publishedAt", () => {
    const post = makeBlogPost({ status: "PUBLISHED", publishedAt: null });
    expect(toPublicBlogSummary(post)).toBeNull();
    expect(toPublicBlogDetail(post)).toBeNull();
  });

  it("returns public-safe fields only for PUBLISHED articles", () => {
    const post = makeBlogPost({ status: "PUBLISHED" });
    const summary = toPublicBlogSummary(post);
    const detail = toPublicBlogDetail(post);

    expect(summary).not.toBeNull();
    expect(summary?.slug).toBe("smart-homes-india-guide");
    expect(summary?.tags).toEqual(["Smart Homes", "Real Estate India"]);
    expect(summary).not.toHaveProperty("sourceSnapshot");
    expect(summary).not.toHaveProperty("approvedById");
    expect(summary).not.toHaveProperty("rejectionReason");
    expect(summary).not.toHaveProperty("sourceSocialJobId");

    expect(detail).not.toBeNull();
    expect(detail?.content).toContain("Smart home adoption");
    expect(detail?.images).toHaveLength(1);
    expect(detail).not.toHaveProperty("sourceSnapshot");
  });

  it("safely parses tags and images JSON", () => {
    expect(parseBlogTags(["A", "", "B"])).toEqual(["A", "B"]);
    expect(parseBlogTags(null)).toEqual([]);
    expect(parseBlogImages([{ url: "https://example.com/a.jpg" }, { bad: true }])).toEqual([
      { url: "https://example.com/a.jpg" },
    ]);
    expect(parseBlogImages("invalid" as unknown as null)).toEqual([]);
  });
});
