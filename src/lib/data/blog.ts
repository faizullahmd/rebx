import { prisma } from "@/lib/prisma";
import type { BlogPost, Prisma } from "@prisma/client";

export interface BlogImageItem {
  url: string;
  alt?: string;
  caption?: string;
  source?: string;
  type?: "cover" | "inline";
  section?: string;
}

export interface PublicBlogSummary {
  id: string;
  slug: string;
  title: string;
  seoTitle: string;
  metaDescription: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  tags: string[];
  readingTimeMinutes: number;
  wordCount: number;
  publishedAt: string;
}

export interface PublicBlogDetail extends PublicBlogSummary {
  content: string;
  images: BlogImageItem[];
  category?: string;
}

export function parseBlogTags(raw: Prisma.JsonValue | null | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function parseBlogImages(raw: Prisma.JsonValue | null | undefined): BlogImageItem[] {
  if (!Array.isArray(raw)) return [];
  const result: BlogImageItem[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      typeof (item as Record<string, unknown>).url === "string"
    ) {
      const obj = item as Record<string, unknown>;
      const type =
        obj.type === "cover" || obj.type === "inline" ? obj.type : undefined;
      result.push({
        url: obj.url as string,
        ...(typeof obj.alt === "string" ? { alt: obj.alt } : {}),
        ...(typeof obj.caption === "string" ? { caption: obj.caption } : {}),
        ...(typeof obj.source === "string" ? { source: obj.source } : {}),
        ...(type ? { type } : {}),
        ...(typeof obj.section === "string" && obj.section.trim()
          ? { section: obj.section.trim() }
          : {}),
      });
    }
  }
  return result;
}

/**
 * Maps a persisted BlogPost to a public summary.
 * Returns null if the post is not PUBLISHED with a valid publishedAt timestamp.
 */
export function toPublicBlogSummary(post: BlogPost): PublicBlogSummary | null {
  if (post.status !== "PUBLISHED" || !post.publishedAt) {
    return null;
  }
  return {
    id: post.id,
    slug: post.slug,
    title: post.title,
    seoTitle: post.seoTitle,
    metaDescription: post.metaDescription,
    excerpt: post.excerpt,
    coverImageUrl: post.coverImageUrl,
    tags: parseBlogTags(post.tags),
    readingTimeMinutes: post.readingTimeMinutes,
    wordCount: post.wordCount,
    publishedAt: post.publishedAt.toISOString(),
  };
}

function extractSnapshotDetailsForPublic(
  snapshot: Prisma.JsonValue | null | undefined
): {
  category?: string;
  promptByUrl: Map<string, { type: "cover" | "inline"; section?: string }>;
} {
  const promptByUrl = new Map<string, { type: "cover" | "inline"; section?: string }>();
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return { promptByUrl };
  }
  const obj = snapshot as Record<string, unknown>;
  const category =
    typeof obj.category === "string" && obj.category.trim()
      ? obj.category.trim()
      : undefined;

  if (Array.isArray(obj.imagePrompts)) {
    for (const p of obj.imagePrompts) {
      if (!p || typeof p !== "object" || Array.isArray(p)) continue;
      const item = p as Record<string, unknown>;
      const url = typeof item.fulfilledByUrl === "string" ? item.fulfilledByUrl.trim() : "";
      if (!url) continue;
      const type = item.type === "cover" || item.type === "inline" ? item.type : "inline";
      const section =
        typeof item.section === "string" && item.section.trim()
          ? item.section.trim()
          : undefined;
      promptByUrl.set(url, { type, section });
    }
  }

  return { category, promptByUrl };
}

/**
 * Maps a persisted BlogPost to a public detail payload.
 * Returns null if the post is not PUBLISHED with a valid publishedAt timestamp.
 */
export function toPublicBlogDetail(post: BlogPost): PublicBlogDetail | null {
  const summary = toPublicBlogSummary(post);
  if (!summary) return null;

  const { category, promptByUrl } = extractSnapshotDetailsForPublic(
    post.sourceSnapshot
  );
  const images = parseBlogImages(post.images).map((img) => {
    const matched = promptByUrl.get(img.url);
    if (!matched) return img;
    return {
      ...img,
      type: img.type ?? matched.type,
      section: img.section ?? matched.section,
    };
  });

  return {
    ...summary,
    content: post.content,
    images,
    ...(category ? { category } : {}),
  };
}

export async function getPublishedBlogPosts(options?: {
  page?: number;
  pageSize?: number;
  q?: string;
  tag?: string;
}): Promise<{
  items: PublicBlogSummary[];
  total: number;
  page: number;
  pageSize: number;
}> {
  const page = Math.max(1, options?.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, options?.pageSize ?? 12));
  const q = options?.q?.trim();
  const tag = options?.tag?.trim();

  const where: Prisma.BlogPostWhereInput = {
    status: "PUBLISHED",
    publishedAt: { not: null },
    ...(q
      ? {
          OR: [
            { title: { contains: q } },
            { metaDescription: { contains: q } },
            { excerpt: { contains: q } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.blogPost.findMany({
      where,
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
      skip: tag ? 0 : (page - 1) * pageSize,
      take: tag ? 100 : pageSize,
    }),
    prisma.blogPost.count({ where }),
  ]);

  let items = rows
    .map(toPublicBlogSummary)
    .filter((item): item is PublicBlogSummary => item !== null);

  if (tag) {
    const normalizedTag = tag.toLowerCase();
    items = items.filter((item) =>
      item.tags.some((t) => t.toLowerCase() === normalizedTag)
    );
    const paged = items.slice((page - 1) * pageSize, page * pageSize);
    return { items: paged, total: items.length, page, pageSize };
  }

  return { items, total, page, pageSize };
}

export async function getPublishedBlogPostBySlug(
  slug: string
): Promise<PublicBlogDetail | null> {
  const trimmed = slug.trim();
  if (!trimmed) return null;

  const post = await prisma.blogPost.findFirst({
    where: {
      slug: trimmed,
      status: "PUBLISHED",
      publishedAt: { not: null },
    },
  });

  if (!post) return null;
  return toPublicBlogDetail(post);
}

export function selectRelatedBlogPosts(
  candidates: BlogPost[],
  params: {
    currentPostId: string;
    category?: string | null;
    tags?: string[];
    limit?: number;
  }
): PublicBlogSummary[] {
  const limit = Math.min(3, Math.max(1, params.limit ?? 3));
  const targetCategory = params.category?.trim().toLowerCase() || "";
  const targetTags = new Set(
    (params.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)
  );

  const scored: Array<{ summary: PublicBlogSummary; score: number }> = [];
  for (const post of candidates) {
    if (post.id === params.currentPostId) continue;
    const summary = toPublicBlogSummary(post);
    if (!summary) continue;

    let score = 0;
    const { category } = extractSnapshotDetailsForPublic(post.sourceSnapshot);
    if (targetCategory && category && category.toLowerCase() === targetCategory) {
      score += 3;
    }
    for (const tag of summary.tags) {
      if (targetTags.has(tag.toLowerCase())) {
        score += 2;
      }
    }
    scored.push({ summary, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (
      new Date(b.summary.publishedAt).getTime() -
      new Date(a.summary.publishedAt).getTime()
    );
  });

  return scored.slice(0, limit).map((item) => item.summary);
}

export async function getRelatedPublishedBlogPosts(params: {
  currentPostId: string;
  category?: string | null;
  tags?: string[];
  limit?: number;
}): Promise<PublicBlogSummary[]> {
  const candidates = await prisma.blogPost.findMany({
    where: {
      id: { not: params.currentPostId },
      status: "PUBLISHED",
      publishedAt: { not: null },
    },
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: 30,
  });

  return selectRelatedBlogPosts(candidates, params);
}

export async function getPublishedBlogSlugsForSitemap(): Promise<
  { slug: string; updatedAt: Date }[]
> {
  return prisma.blogPost.findMany({
    where: {
      status: "PUBLISHED",
      publishedAt: { not: null },
    },
    select: {
      slug: true,
      updatedAt: true,
    },
    orderBy: { publishedAt: "desc" },
  });
}
