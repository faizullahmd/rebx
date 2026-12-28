import { z } from "zod";
import { countWords } from "@/lib/video-studio/script-utils";

export const generatedBlogArticleSchema = z.object({
  title: z.string().trim().min(10, "Article title is too short").max(255),
  seoTitle: z.string().trim().min(10, "SEO title is too short").max(255),
  metaDescription: z
    .string()
    .trim()
    .min(40, "Meta description must be at least 40 characters")
    .max(320, "Meta description must be at most 320 characters"),
  excerpt: z.string().trim().min(30, "Excerpt is too short").max(600),
  slug: z.string().trim().min(3).max(200).optional(),
  category: z.string().trim().min(2).max(80),
  tags: z.array(z.string().trim().min(2).max(60)).min(2).max(8),
  keywords: z.array(z.string().trim().min(2).max(80)).min(2).max(12),
  content: z
    .string()
    .trim()
    .min(500, "Article content is too short")
    .refine((val) => countWords(val) >= 450, {
      message: "Article content must be at least 450 words (target 600-800 words)",
    }),
  imagePrompt: z.string().trim().max(500).optional(),
});

export type GeneratedBlogArticle = z.infer<typeof generatedBlogArticleSchema>;

export function slugifyBlogTitle(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 180);
  return base || "rebx-real-estate-guide";
}

export function countBlogWords(text: string): number {
  return countWords(text);
}

export function estimateReadingTimeMinutes(wordCount: number): number {
  return Math.max(1, Math.round(wordCount / 160));
}

export function validateArticleStructure(article: GeneratedBlogArticle): {
  valid: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  if (!/^##\s+/m.test(article.content)) {
    issues.push("Article must include section headings (## Heading).");
  }
  const wordCount = countBlogWords(article.content);
  if (wordCount < 450) {
    issues.push(`Article word count (${wordCount}) is below minimum 450 words.`);
  }
  return { valid: issues.length === 0, issues };
}

export const adminBlogUpdateSchema = z.object({
  title: z.string().trim().min(10, "Title must be at least 10 characters").max(255),
  seoTitle: z
    .string()
    .trim()
    .min(10, "SEO title must be at least 10 characters")
    .max(255),
  metaDescription: z
    .string()
    .trim()
    .min(40, "Meta description must be at least 40 characters")
    .max(320, "Meta description must be at most 320 characters"),
  excerpt: z
    .string()
    .trim()
    .min(20, "Excerpt must be at least 20 characters")
    .max(600)
    .optional()
    .or(z.literal("")),
  slug: z.string().trim().min(3).max(200).optional(),
  category: z.string().trim().min(2).max(80).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
  keywords: z.array(z.string().trim().min(1).max(80)).max(15).optional(),
  content: z
    .string()
    .trim()
    .min(200, "Article content is too short"),
  coverImageUrl: z
    .string()
    .trim()
    .refine(isSafeBlogImageUrl, {
      message: "Cover image URL must use https://, http://, or /uploads/.",
    })
    .nullable()
    .optional(),
  images: z
    .array(
      z.object({
        url: z.string().trim().refine(isSafeBlogImageUrl, {
          message: "Image URL must use https://, http://, or /uploads/.",
        }),
        alt: z.string().trim().max(255).optional(),
        caption: z.string().trim().max(255).optional(),
        source: z.string().trim().max(80).optional(),
        type: z.enum(["cover", "inline"]).optional(),
        section: z.string().trim().max(120).optional(),
      })
    )
    .max(10)
    .optional(),
  imagePrompts: z
    .array(
      z.object({
        type: z.enum(["cover", "inline"]),
        section: z.string().trim().max(120).optional(),
        alt: z.string().trim().max(255),
        prompt: z.string().trim().max(1000),
        fulfilledByUrl: z.string().trim().optional(),
      })
    )
    .max(10)
    .optional(),
});

export type AdminBlogUpdateInput = z.infer<typeof adminBlogUpdateSchema>;

export const adminBlogRejectSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Please provide a rejection reason (at least 5 characters).")
    .max(1000),
});

export const adminBlogScheduleSchema = z.object({
  scheduledFor: z
    .string()
    .trim()
    .refine(
      (val) => {
        const d = new Date(val);
        return !Number.isNaN(d.getTime()) && d.getTime() > Date.now();
      },
      { message: "Scheduled publication date/time must be in the future." }
    ),
});

export function validatePostForApproval(post: {
  title: string;
  seoTitle: string;
  metaDescription: string;
  slug: string;
  content: string;
}): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (post.title.trim().length < 10) issues.push("Title must be at least 10 characters.");
  if (post.seoTitle.trim().length < 10) issues.push("SEO title must be at least 10 characters.");
  if (post.metaDescription.trim().length < 40) {
    issues.push("Meta description must be at least 40 characters.");
  }
  if (post.slug.trim().length < 3) issues.push("Slug is required.");
  const words = countBlogWords(post.content);
  if (words < 450) {
    issues.push(`Article must be at least 450 words before approval (currently ${words}).`);
  }
  if (!/^##\s+/m.test(post.content)) {
    issues.push("Article must include section headings (## Heading).");
  }
  return { valid: issues.length === 0, issues };
}

export const MAX_MANUAL_JSON_BYTES = 200_000;

export function isSafeBlogImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/uploads/")) return true;
  if (trimmed.startsWith("/api/admin/")) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const manualBlogImageEntrySchema = z
  .object({
    type: z.enum(["cover", "inline"]).optional().default("inline"),
    section: z.string().trim().max(120).optional(),
    alt: z.string().trim().min(2, "Image alt text is required").max(255),
    caption: z.string().trim().max(255).optional(),
    prompt: z.string().trim().max(1000).optional(),
    url: z
      .string()
      .trim()
      .refine(isSafeBlogImageUrl, {
        message: "Image URL must use https://, http://, or /uploads/.",
      })
      .optional(),
  })
  .refine((entry) => Boolean(entry.url || entry.prompt), {
    message: "Each image entry must include a valid url or an image prompt.",
  });

export const manualBlogCreateSchema = z.object({
  title: z.string().trim().min(10, "Title must be at least 10 characters").max(255),
  slug: z.string().trim().min(3).max(200).optional().or(z.literal("")),
  excerpt: z
    .string()
    .trim()
    .min(20, "Excerpt must be at least 20 characters")
    .max(600),
  content: z
    .string()
    .trim()
    .min(200, "Article content must be at least 200 characters"),
  seoTitle: z
    .string()
    .trim()
    .min(10, "SEO title must be at least 10 characters")
    .max(255),
  metaDescription: z
    .string()
    .trim()
    .min(40, "Meta description must be at least 40 characters")
    .max(320, "Meta description must be at most 320 characters"),
  category: z.string().trim().min(2, "Category is required").max(80),
  tags: z
    .array(z.string().trim().min(1).max(60))
    .min(1, "At least 1 tag is required")
    .max(10),
  keywords: z.array(z.string().trim().min(1).max(80)).max(15).optional().default([]),
  images: z.array(manualBlogImageEntrySchema).max(10).optional().default([]),
});

export type ManualBlogCreateInput = z.infer<typeof manualBlogCreateSchema>;
