import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import type { Actor } from "@/lib/permissions";
import type { BlogImageItem } from "@/lib/data/blog";
import { BlogAdminError } from "./admin";
import {
  countBlogWords,
  estimateReadingTimeMinutes,
  manualBlogCreateSchema,
  slugifyBlogTitle,
} from "./schemas";

export interface ManualImagePromptMetadata {
  type: "cover" | "inline";
  section?: string;
  alt: string;
  prompt: string;
  fulfilledByUrl?: string;
}

async function resolveUniqueManualSlug(preferredSlugOrTitle: string): Promise<string> {
  const base = slugifyBlogTitle(preferredSlugOrTitle);
  const existing = await prisma.blogPost.findUnique({
    where: { slug: base },
    select: { id: true },
  });
  if (!existing) return base;
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * Creates a manual BlogPost from validated ChatGPT/admin JSON without requiring
 * GEMINI_API_KEY or a VideoProject source. Always saves as PENDING_REVIEW.
 */
export async function createManualBlogPost(rawInput: unknown, actor: Actor) {
  const parsed = manualBlogCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
    throw new BlogAdminError(
      `${pathLabel}${firstIssue?.message ?? "Invalid manual blog JSON."}`,
      400,
      "VALIDATION_ERROR"
    );
  }

  const data = parsed.data;
  const wordCount = countBlogWords(data.content);
  const readingTimeMinutes = estimateReadingTimeMinutes(wordCount);
  const requestedSlug = data.slug?.trim() || data.title;

  const seenUrls = new Set<string>();
  const uploadedImages: BlogImageItem[] = [];
  const imagePrompts: ManualImagePromptMetadata[] = [];
  let explicitCoverUrl: string | null = null;

  for (const entry of data.images) {
    const cleanUrl = entry.url?.trim();
    if (cleanUrl && !seenUrls.has(cleanUrl)) {
      seenUrls.add(cleanUrl);
      const item: BlogImageItem = {
        url: cleanUrl,
        alt: entry.alt,
        caption: entry.caption || entry.section || undefined,
        source: cleanUrl.startsWith("/uploads/") ? "manual_upload" : "manual_url",
        type: entry.type,
        ...(entry.section ? { section: entry.section } : {}),
      };
      if (entry.type === "cover" && !explicitCoverUrl) {
        explicitCoverUrl = cleanUrl;
        uploadedImages.unshift(item);
      } else {
        uploadedImages.push(item);
      }
    }

    if (entry.prompt?.trim()) {
      imagePrompts.push({
        type: entry.type,
        ...(entry.section ? { section: entry.section } : {}),
        alt: entry.alt,
        prompt: entry.prompt.trim(),
        ...(cleanUrl ? { fulfilledByUrl: cleanUrl } : {}),
      });
    }
  }

  const coverImageUrl = explicitCoverUrl ?? uploadedImages[0]?.url ?? null;
  const slug = await resolveUniqueManualSlug(requestedSlug);

  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.blogPost.create({
        data: {
          slug,
          title: data.title,
          seoTitle: data.seoTitle,
          metaDescription: data.metaDescription,
          excerpt: data.excerpt,
          content: data.content,
          coverImageUrl,
          images: uploadedImages as unknown as Prisma.InputJsonValue,
          tags: data.tags as unknown as Prisma.InputJsonValue,
          wordCount,
          readingTimeMinutes,
          status: "PENDING_REVIEW",
          sourceProjectId: null,
          sourceSocialJobId: null,
          sourceSnapshot: {
            creationMethod: "MANUAL",
            category: data.category,
            keywords: data.keywords,
            imagePrompts,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      await recordAudit(tx, actor, {
        action: "BLOG_CREATED_MANUAL",
        entityType: "BlogPost",
        entityId: created.id,
        summary: `Created manual article "${created.title}" (${wordCount} words) as PENDING_REVIEW`,
        metadata: {
          creationMethod: "MANUAL",
          wordCount,
          imageCount: uploadedImages.length,
          promptCount: imagePrompts.length,
        },
      });

      return created;
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new BlogAdminError(
        `An article with slug "${slug}" already exists. Please adjust the slug and try again.`,
        409,
        "SLUG_CONFLICT"
      );
    }
    throw err;
  }
}
