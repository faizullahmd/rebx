import { describe, expect, it } from "vitest";
import type { BlogPost, BlogPostStatus } from "@prisma/client";
import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
  planArticleSectionImages,
} from "@/lib/blog/markdown";
import { selectRelatedBlogPosts, toPublicBlogDetail } from "@/lib/data/blog";

function makePost(overrides: Partial<BlogPost> = {}): BlogPost {
  const now = new Date("2026-12-20T10:00:00.000Z");
  return {
    id: "post_1",
    slug: "buying-flat-checklist",
    title: "7 Things to Check Before Buying a Flat in India",
    seoTitle: "7 Things to Check Before Buying a Flat | REBX",
    metaDescription: "Verify RERA, ownership title, approvals, and construction quality.",
    excerpt: "A complete checklist before buying a flat in India.",
    content: "## Introduction\n\nBuying a flat is a big step.",
    coverImageUrl: "/uploads/blog/cover.png",
    images: [],
    tags: ["Real Estate", "Home Buying"],
    readingTimeMinutes: 5,
    wordCount: 740,
    status: "PUBLISHED",
    sourceProjectId: null,
    sourceSocialJobId: null,
    sourceSnapshot: { category: "Buyer Guide" },
    approvedById: 1001,
    approvedAt: now,
    rejectedAt: null,
    rejectionReason: null,
    scheduledFor: null,
    publishedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Blog Markdown & Inline Image Placement", () => {
  it("parses headings, paragraphs, bullet lists, numbered lists, and bold/link inline tokens", () => {
    const md = [
      "## Introduction",
      "",
      "Buying a home requires **careful due diligence** and [verified listings](/listings).",
      "",
      "### Key Checks",
      "- Verify **RERA registration**",
      "- Check *Encumbrance Certificate*",
      "",
      "1. Inspect title deed",
      "2. Review sale agreement",
      "",
      "## Conclusion",
      "**Always verify every document before paying an advance.**",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      "h2",
      "p",
      "h3",
      "ul",
      "ol",
      "h2",
      "p",
    ]);

    const conclusionTokens = parseInlineMarkdown(
      blocks[6].type === "p" ? blocks[6].text : ""
    );
    expect(conclusionTokens).toEqual([
      {
        type: "bold",
        text: "Always verify every document before paying an advance.",
      },
    ]);

    const introTokens = parseInlineMarkdown(
      blocks[1].type === "p" ? blocks[1].text : ""
    );
    expect(introTokens).toEqual([
      { type: "text", text: "Buying a home requires " },
      { type: "bold", text: "careful due diligence" },
      { type: "text", text: " and " },
      { type: "link", text: "verified listings", href: "/listings" },
      { type: "text", text: "." },
    ]);
  });

  it("rejects unsafe javascript: links in inline Markdown", () => {
    const tokens = parseInlineMarkdown("Click [here](javascript:alert(1)) now");
    expect(tokens).toEqual([
      { type: "text", text: "Click " },
      { type: "text", text: "here" },
      { type: "text", text: " now" },
    ]);
  });

  it("places inline images near matching sections without duplicating cover or inline images", () => {
    const md = [
      "## Introduction",
      "Opening paragraph.",
      "",
      "## Verify the RERA Registration",
      "Check the state RERA portal.",
      "",
      "## Inspect Construction Quality",
      "Inspect wall finishing and plumbing.",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    const plan = planArticleSectionImages({
      blocks,
      coverImageUrl: "/uploads/blog/cover.png",
      images: [
        {
          url: "/uploads/blog/cover.png",
          alt: "Cover",
          type: "cover",
        },
        {
          url: "/uploads/blog/rera.png",
          alt: "Buyer checking RERA",
          caption: "Verify the RERA Registration",
          type: "inline",
          section: "Verify the RERA Registration",
        },
        {
          url: "/uploads/blog/extra.png",
          alt: "Extra architectural photo",
          type: "inline",
        },
      ],
    });

    // RERA heading is block index 2; its first paragraph is block index 3
    expect(plan.inlineImagesByBlockIndex.get(3)).toHaveLength(1);
    expect(plan.inlineImagesByBlockIndex.get(3)?.[0].url).toBe(
      "/uploads/blog/rera.png"
    );
    // Cover is excluded, RERA is placed inline, only extra remains in gallery
    expect(plan.galleryImages.map((g) => g.url)).toEqual([
      "/uploads/blog/extra.png",
    ]);
  });

  it("handles articles with no images without errors or placeholders", () => {
    const blocks = parseMarkdownBlocks("## Intro\n\nSimple article.");
    const plan = planArticleSectionImages({
      blocks,
      coverImageUrl: null,
      images: [],
    });
    expect(plan.inlineImagesByBlockIndex.size).toBe(0);
    expect(plan.galleryImages).toEqual([]);
  });

  it("enriches section metadata from sourceSnapshot.imagePrompts for saved drafts without exposing sourceSnapshot", () => {
    const post = makePost({
      images: [
        {
          url: "/uploads/blog/rera.png",
          alt: "RERA check",
          caption: "Verify the RERA Registration",
        },
      ],
      sourceSnapshot: {
        category: "Buyer Guide",
        imagePrompts: [
          {
            type: "inline",
            section: "Verify the RERA Registration",
            alt: "RERA check",
            prompt: "Prompt text",
            fulfilledByUrl: "/uploads/blog/rera.png",
          },
        ],
      },
    });

    const detail = toPublicBlogDetail(post);
    expect(detail).not.toBeNull();
    expect(detail).not.toHaveProperty("sourceSnapshot");
    expect(detail?.category).toBe("Buyer Guide");
    expect(detail?.images[0].section).toBe("Verify the RERA Registration");
  });
});

describe("Related Articles Filtering & Ranking", () => {
  it("excludes current post and non-published posts, and ranks by category/tags", () => {
    const nonPublished: BlogPostStatus[] = [
      "PENDING_REVIEW",
      "APPROVED",
      "SCHEDULED",
      "REJECTED",
    ];
    const candidates: BlogPost[] = [
      makePost({ id: "current", slug: "current-article" }),
      ...nonPublished.map((status, idx) =>
        makePost({
          id: `hidden_${idx}`,
          slug: `hidden-${idx}`,
          status,
        })
      ),
      makePost({
        id: "rel_tag_only",
        slug: "rel-tag-only",
        tags: ["Home Buying"],
        sourceSnapshot: { category: "Market Trends" },
        publishedAt: new Date("2026-12-22T10:00:00.000Z"),
      }),
      makePost({
        id: "rel_best_match",
        slug: "rel-best-match",
        tags: ["Real Estate", "Home Buying"],
        sourceSnapshot: { category: "Buyer Guide" },
        publishedAt: new Date("2026-12-19T10:00:00.000Z"),
      }),
      makePost({
        id: "rel_other",
        slug: "rel-other",
        tags: ["Commercial"],
        sourceSnapshot: { category: "Investing" },
        publishedAt: new Date("2026-12-23T10:00:00.000Z"),
      }),
    ];

    const related = selectRelatedBlogPosts(candidates, {
      currentPostId: "current",
      category: "Buyer Guide",
      tags: ["Real Estate", "Home Buying"],
      limit: 3,
    });

    expect(related.map((r) => r.id)).toEqual([
      "rel_best_match",
      "rel_tag_only",
      "rel_other",
    ]);
  });
});
