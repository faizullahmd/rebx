import { GoogleGenAI } from "@google/genai";
import { Prisma, type BlogPostStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import type { Actor } from "@/lib/permissions";
import { parseBlogImages, parseBlogTags } from "@/lib/data/blog";
import { getGeminiModelName } from "@/lib/video-studio/gemini";
import { extractAndParseJson } from "@/lib/video-studio/script-utils";
import {
  adminBlogUpdateSchema,
  countBlogWords,
  estimateReadingTimeMinutes,
  generatedBlogArticleSchema,
  slugifyBlogTitle,
  validateArticleStructure,
  validatePostForApproval,
  type AdminBlogUpdateInput,
} from "./schemas";
import { resolveAndPrepareBlogImages, type GenerateImageFn, type UploadImageFn } from "./images";
import type { GenerateArticleJsonFn } from "./generator";

export class BlogAdminError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = "BAD_REQUEST") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function extractSnapshotMetadata(snapshot: Prisma.JsonValue | null | undefined): {
  category: string;
  keywords: string[];
  imagePrompts: Array<{
    type: "cover" | "inline";
    section?: string;
    alt: string;
    prompt: string;
    fulfilledByUrl?: string;
  }>;
} {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return { category: "General", keywords: [], imagePrompts: [] };
  }
  const obj = snapshot as Record<string, unknown>;
  const category =
    typeof obj.category === "string" && obj.category.trim()
      ? obj.category.trim()
      : "General";
  const keywords = Array.isArray(obj.keywords)
    ? obj.keywords.filter((k): k is string => typeof k === "string")
    : [];
  const imagePrompts = Array.isArray(obj.imagePrompts)
    ? obj.imagePrompts.filter(
        (p): p is {
          type: "cover" | "inline";
          section?: string;
          alt: string;
          prompt: string;
          fulfilledByUrl?: string;
        } =>
          Boolean(p) &&
          typeof p === "object" &&
          !Array.isArray(p) &&
          typeof (p as Record<string, unknown>).prompt === "string"
      )
    : [];
  return { category, keywords, imagePrompts };
}

export async function listAdminBlogDashboard(filters?: {
  status?: string;
  category?: string;
  q?: string;
}) {
  const statusFilter = filters?.status?.trim();
  const categoryFilter = filters?.category?.trim().toLowerCase();
  const q = filters?.q?.trim();

  const where: Prisma.BlogPostWhereInput = {
    ...(statusFilter && statusFilter !== "ALL"
      ? { status: statusFilter as BlogPostStatus }
      : {}),
    ...(q
      ? {
          OR: [
            { title: { contains: q } },
            { seoTitle: { contains: q } },
            { metaDescription: { contains: q } },
          ],
        }
      : {}),
  };

  const [posts, pendingCount, failedLogs, recentLogs] = await Promise.all([
    prisma.blogPost.findMany({
      where,
      include: {
        sourceProject: { select: { id: true, title: true, category: true } },
        approvedBy: { select: { id: true, name: true, email: true } },
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      take: 100,
    }),
    prisma.blogPost.count({ where: { status: "PENDING_REVIEW" } }),
    prisma.blogGenerationLog.findMany({
      where: { status: "FAILED" },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
    prisma.blogGenerationLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
  ]);

  const mapped = posts
    .map((post) => {
      const snap = extractSnapshotMetadata(post.sourceSnapshot);
      return {
        id: post.id,
        slug: post.slug,
        title: post.title,
        seoTitle: post.seoTitle,
        metaDescription: post.metaDescription,
        excerpt: post.excerpt,
        content: post.content,
        coverImageUrl: post.coverImageUrl,
        images: parseBlogImages(post.images),
        tags: parseBlogTags(post.tags),
        keywords: snap.keywords,
        category: snap.category,
        imagePrompts: snap.imagePrompts,
        readingTimeMinutes: post.readingTimeMinutes,
        wordCount: post.wordCount,
        status: post.status,
        sourceProject: post.sourceProject,
        sourceSocialJobId: post.sourceSocialJobId,
        approvedBy: post.approvedBy,
        approvedAt: post.approvedAt?.toISOString() ?? null,
        rejectedAt: post.rejectedAt?.toISOString() ?? null,
        rejectionReason: post.rejectionReason,
        scheduledFor: post.scheduledFor?.toISOString() ?? null,
        publishedAt: post.publishedAt?.toISOString() ?? null,
        createdAt: post.createdAt.toISOString(),
        updatedAt: post.updatedAt.toISOString(),
      };
    })
    .filter((item) =>
      categoryFilter && categoryFilter !== "all"
        ? item.category.toLowerCase() === categoryFilter
        : true
    );

  const categories = Array.from(
    new Set(mapped.map((item) => item.category).filter(Boolean))
  ).sort();

  return {
    posts: mapped,
    categories,
    notifications: {
      pendingReviewCount: pendingCount,
      recentFailedLogs: failedLogs.map((l) => ({
        id: l.id,
        sourceProjectId: l.sourceProjectId,
        message: l.message,
        createdAt: l.createdAt.toISOString(),
      })),
    },
    recentLogs: recentLogs.map((l) => ({
      id: l.id,
      blogPostId: l.blogPostId,
      sourceProjectId: l.sourceProjectId,
      triggerType: l.triggerType,
      status: l.status,
      attemptNumber: l.attemptNumber,
      message: l.message,
      createdAt: l.createdAt.toISOString(),
      completedAt: l.completedAt?.toISOString() ?? null,
    })),
  };
}

export async function getAdminBlogPostHistory(postId: string) {
  const [auditLogs, generationLogs] = await Promise.all([
    prisma.adminAuditLog.findMany({
      where: { entityType: "BlogPost", entityId: postId },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.blogGenerationLog.findMany({
      where: { blogPostId: postId },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  return {
    auditLogs: auditLogs.map((a) => ({
      id: a.id,
      action: a.action,
      summary: a.summary,
      actorEmail: a.actorEmail,
      createdAt: a.createdAt.toISOString(),
    })),
    generationLogs: generationLogs.map((g) => ({
      id: g.id,
      triggerType: g.triggerType,
      status: g.status,
      attemptNumber: g.attemptNumber,
      message: g.message,
      createdAt: g.createdAt.toISOString(),
    })),
  };
}

export async function updateAdminBlogPost(
  postId: string,
  input: AdminBlogUpdateInput,
  actor: Actor
) {
  const parsed = adminBlogUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new BlogAdminError(
      parsed.error.issues[0]?.message ?? "Invalid blog post fields",
      400,
      "VALIDATION_ERROR"
    );
  }

  const data = parsed.data;
  const wordCount = countBlogWords(data.content);
  const readingTimeMinutes = estimateReadingTimeMinutes(wordCount);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.blogPost.findUnique({ where: { id: postId } });
    if (!existing) {
      throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
    }

    const nextSlug = data.slug ? slugifyBlogTitle(data.slug) : existing.slug;
    if (nextSlug !== existing.slug) {
      const slugTaken = await tx.blogPost.findUnique({
        where: { slug: nextSlug },
        select: { id: true },
      });
      if (slugTaken && slugTaken.id !== postId) {
        throw new BlogAdminError(
          `Slug "${nextSlug}" is already used by another article.`,
          409,
          "SLUG_CONFLICT"
        );
      }
    }

    const prevSnap =
      existing.sourceSnapshot &&
      typeof existing.sourceSnapshot === "object" &&
      !Array.isArray(existing.sourceSnapshot)
        ? (existing.sourceSnapshot as Record<string, unknown>)
        : {};

    const nextSnapshot: Record<string, unknown> = {
      ...prevSnap,
      ...(data.category ? { category: data.category } : {}),
      ...(data.keywords ? { keywords: data.keywords } : {}),
      ...(data.imagePrompts ? { imagePrompts: data.imagePrompts } : {}),
    };

    const nextStatus =
      existing.status === "REJECTED" ? "PENDING_REVIEW" : existing.status;

    const updated = await tx.blogPost.update({
      where: { id: postId },
      data: {
        title: data.title,
        seoTitle: data.seoTitle,
        metaDescription: data.metaDescription,
        excerpt: data.excerpt || null,
        slug: nextSlug,
        content: data.content,
        wordCount,
        readingTimeMinutes,
        status: nextStatus,
        ...(data.coverImageUrl !== undefined
          ? { coverImageUrl: data.coverImageUrl }
          : {}),
        ...(data.images !== undefined
          ? { images: data.images as unknown as Prisma.InputJsonValue }
          : {}),
        ...(data.tags ? { tags: data.tags as Prisma.InputJsonValue } : {}),
        sourceSnapshot: nextSnapshot as Prisma.InputJsonValue,
      },
    });

    await recordAudit(tx, actor, {
      action: "BLOG_EDITED",
      entityType: "BlogPost",
      entityId: postId,
      summary: `Edited article "${updated.title}" (${wordCount} words)`,
      metadata: { wordCount, status: updated.status },
    });

    return updated;
  });
}

export async function approveAdminBlogPost(postId: string, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const post = await tx.blogPost.findUnique({ where: { id: postId } });
    if (!post) {
      throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
    }

    if (post.status === "PUBLISHED") {
      throw new BlogAdminError(
        "Article is already published.",
        409,
        "INVALID_TRANSITION"
      );
    }

    if (post.status === "SCHEDULED") {
      throw new BlogAdminError(
        "Scheduled articles are already approved. Use Reschedule or Cancel Schedule instead.",
        409,
        "INVALID_TRANSITION"
      );
    }

    const validation = validatePostForApproval(post);
    if (!validation.valid) {
      throw new BlogAdminError(
        validation.issues.join(" "),
        400,
        "APPROVAL_VALIDATION_FAILED"
      );
    }

    const now = new Date();
    const updated = await tx.blogPost.update({
      where: { id: postId },
      data: {
        status: "APPROVED",
        approvedById: actor.id,
        approvedAt: now,
        rejectedAt: null,
        rejectionReason: null,
      },
    });

    await recordAudit(tx, actor, {
      action: "BLOG_APPROVED",
      entityType: "BlogPost",
      entityId: postId,
      summary: `Approved article "${updated.title}"`,
      metadata: { previousStatus: post.status, newStatus: "APPROVED" },
    });

    return updated;
  });
}

export async function rejectAdminBlogPost(
  postId: string,
  reason: string,
  actor: Actor
) {
  const trimmed = reason.trim();
  if (trimmed.length < 5) {
    throw new BlogAdminError(
      "Rejection reason must be at least 5 characters.",
      400,
      "VALIDATION_ERROR"
    );
  }

  return prisma.$transaction(async (tx) => {
    const post = await tx.blogPost.findUnique({ where: { id: postId } });
    if (!post) {
      throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
    }

    if (post.status === "PUBLISHED") {
      throw new BlogAdminError(
        "Published articles cannot be rejected.",
        409,
        "INVALID_TRANSITION"
      );
    }

    const updated = await tx.blogPost.update({
      where: { id: postId },
      data: {
        status: "REJECTED",
        rejectedAt: new Date(),
        rejectionReason: trimmed,
        scheduledFor: null,
      },
    });

    await recordAudit(tx, actor, {
      action: "BLOG_REJECTED",
      entityType: "BlogPost",
      entityId: postId,
      summary: `Rejected article "${updated.title}": ${trimmed}`,
      metadata: { previousStatus: post.status, newStatus: "REJECTED" },
    });

    return updated;
  });
}

export async function publishAdminBlogPost(
  postId: string,
  actor: Actor | null
) {
  return prisma.$transaction(async (tx) => {
    const post = await tx.blogPost.findUnique({ where: { id: postId } });
    if (!post) {
      throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
    }

    if (post.status === "PUBLISHED") {
      throw new BlogAdminError(
        "Article is already published.",
        409,
        "ALREADY_PUBLISHED"
      );
    }

    if (post.status !== "APPROVED" && post.status !== "SCHEDULED") {
      throw new BlogAdminError(
        `Cannot publish article in status ${post.status}. Admin approval is required first.`,
        400,
        "APPROVAL_REQUIRED"
      );
    }

    if (!post.approvedAt) {
      throw new BlogAdminError(
        "Article must be approved by an administrator before publishing.",
        400,
        "APPROVAL_REQUIRED"
      );
    }

    const validation = validatePostForApproval(post);
    if (!validation.valid) {
      throw new BlogAdminError(
        validation.issues.join(" "),
        400,
        "PUBLISH_VALIDATION_FAILED"
      );
    }

    const now = new Date();
    const updateResult = await tx.blogPost.updateMany({
      where: {
        id: postId,
        status: { in: ["APPROVED", "SCHEDULED"] },
        approvedAt: { not: null },
      },
      data: {
        status: "PUBLISHED",
        publishedAt: now,
        scheduledFor: null,
      },
    });

    if (updateResult.count !== 1) {
      throw new BlogAdminError(
        "Article was already published or is no longer eligible for publishing.",
        409,
        "ALREADY_PUBLISHED"
      );
    }

    const updated = await tx.blogPost.findUnique({ where: { id: postId } });
    if (!updated) {
      throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
    }

    await recordAudit(tx, actor, {
      action: "BLOG_PUBLISHED",
      entityType: "BlogPost",
      entityId: postId,
      summary: actor
        ? `Published article "${updated.title}"`
        : `Published scheduled article "${updated.title}" via daily cron`,
      metadata: {
        previousStatus: post.status,
        newStatus: "PUBLISHED",
        viaCron: !actor,
      },
    });

    return updated;
  });
}

export async function scheduleAdminBlogPost(
  postId: string,
  scheduledForIso: string,
  actor: Actor
) {
  const scheduledDate = new Date(scheduledForIso);
  if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now()) {
    throw new BlogAdminError(
      "Scheduled publication date/time must be in the future.",
      400,
      "INVALID_SCHEDULE_DATE"
    );
  }

  return prisma.$transaction(async (tx) => {
    const post = await tx.blogPost.findUnique({ where: { id: postId } });
    if (!post) {
      throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
    }

    if (post.status !== "APPROVED" && post.status !== "SCHEDULED") {
      throw new BlogAdminError(
        `Cannot schedule article in status ${post.status}. Admin approval is required first.`,
        400,
        "APPROVAL_REQUIRED"
      );
    }

    const updated = await tx.blogPost.update({
      where: { id: postId },
      data: {
        status: "SCHEDULED",
        scheduledFor: scheduledDate,
      },
    });

    await recordAudit(tx, actor, {
      action:
        post.status === "SCHEDULED" ? "BLOG_RESCHEDULED" : "BLOG_SCHEDULED",
      entityType: "BlogPost",
      entityId: postId,
      summary: `Scheduled "${updated.title}" for ${scheduledDate.toISOString()}`,
      metadata: {
        previousStatus: post.status,
        scheduledFor: scheduledDate.toISOString(),
      },
    });

    return updated;
  });
}

export async function cancelScheduleAdminBlogPost(postId: string, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const post = await tx.blogPost.findUnique({ where: { id: postId } });
    if (!post) {
      throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
    }

    if (post.status !== "SCHEDULED") {
      throw new BlogAdminError(
        `Cannot cancel schedule when status is ${post.status}.`,
        400,
        "INVALID_TRANSITION"
      );
    }

    const updated = await tx.blogPost.update({
      where: { id: postId },
      data: {
        status: "APPROVED",
        scheduledFor: null,
      },
    });

    await recordAudit(tx, actor, {
      action: "BLOG_SCHEDULE_CANCELLED",
      entityType: "BlogPost",
      entityId: postId,
      summary: `Cancelled scheduled publication for "${updated.title}"`,
      metadata: { previousStatus: "SCHEDULED", newStatus: "APPROVED" },
    });

    return updated;
  });
}

async function defaultRegenerateAiJson(params: {
  systemInstruction: string;
  userPrompt: string;
  modelName: string;
}): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: params.modelName,
    contents: params.userPrompt,
    config: {
      systemInstruction: params.systemInstruction,
      responseMimeType: "application/json",
    },
  });
  return response.text ?? "";
}

export async function regenerateAdminBlogPost(params: {
  postId: string;
  actor: Actor;
  generateArticleJsonFn?: GenerateArticleJsonFn;
  generateImageFn?: GenerateImageFn;
  uploadImageFn?: UploadImageFn;
}) {
  const existing = await prisma.blogPost.findUnique({
    where: { id: params.postId },
    include: {
      sourceProject: {
        include: {
          scenes: { orderBy: [{ order: "asc" }, { position: "asc" }] },
        },
      },
    },
  });

  if (!existing) {
    throw new BlogAdminError("Blog article not found.", 404, "NOT_FOUND");
  }

  if (existing.status === "PUBLISHED") {
    throw new BlogAdminError(
      "Cannot regenerate an already published article.",
      409,
      "INVALID_TRANSITION"
    );
  }

  if (!existing.sourceProject) {
    throw new BlogAdminError(
      "Source VideoProject is missing and cannot be regenerated.",
      400,
      "MISSING_SOURCE_PROJECT"
    );
  }

  const project = existing.sourceProject;
  const modelName = getGeminiModelName();
  const log = await prisma.blogGenerationLog.create({
    data: {
      blogPostId: existing.id,
      sourceProjectId: project.id,
      triggerType: "REGENERATE",
      status: "STARTED",
      attemptNumber: 1,
      modelName,
      message: `Regenerating article "${existing.title}"`,
    },
  });

  try {
    const scenesText = project.scenes
      .map(
        (s, idx) =>
          `Scene ${idx + 1}: ${s.title}\nNarration: ${s.narration}${
            s.onScreenText ? `\nOn-screen: ${s.onScreenText}` : ""
          }`
      )
      .join("\n\n");

    const systemInstruction =
      "You are an expert Indian real estate editorial writer for REBX. Expand the video project into a fresh 600-800 word educational Markdown article with ## headings, Indian real-estate examples, practical tips, conclusion, and natural REBX internal links. Return ONLY valid JSON.";
    const userPrompt = `Video Title: ${project.title}\nCategory: ${project.category}\n\nScenes:\n${scenesText}\n\nReturn JSON with title, seoTitle, metaDescription, excerpt, slug, category, tags, keywords, content, imagePrompt.`;

    const genFn = params.generateArticleJsonFn ?? defaultRegenerateAiJson;
    const rawText = await genFn({ systemInstruction, userPrompt, modelName });
    const parsed = extractAndParseJson(rawText);
    if (!parsed.ok) {
      throw new Error(`AI response could not be parsed as JSON: ${parsed.error}`);
    }

    const validated = generatedBlogArticleSchema.safeParse(parsed.data);
    if (!validated.success) {
      throw new Error(
        validated.error.issues[0]?.message ?? "Invalid regenerated article schema."
      );
    }

    const structureCheck = validateArticleStructure(validated.data);
    if (!structureCheck.valid) {
      throw new Error(structureCheck.issues.join(" "));
    }

    const article = validated.data;
    const wordCount = countBlogWords(article.content);
    const readingTimeMinutes = estimateReadingTimeMinutes(wordCount);

    const media = await resolveAndPrepareBlogImages({
      projectId: project.id,
      articleTitle: article.title,
      scenes: project.scenes,
      fallbackImagePrompt: article.imagePrompt,
      generateImageFn: params.generateImageFn,
      uploadImageFn: params.uploadImageFn,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const post = await tx.blogPost.update({
        where: { id: existing.id },
        data: {
          title: article.title,
          seoTitle: article.seoTitle,
          metaDescription: article.metaDescription,
          excerpt: article.excerpt,
          content: article.content,
          coverImageUrl: media.coverImageUrl ?? existing.coverImageUrl,
          images:
            media.images.length > 0
              ? (media.images as unknown as Prisma.InputJsonValue)
              : (existing.images ?? Prisma.JsonNull),
          tags: article.tags as unknown as Prisma.InputJsonValue,
          wordCount,
          readingTimeMinutes,
          status: "PENDING_REVIEW",
          approvedById: null,
          approvedAt: null,
          rejectedAt: null,
          rejectionReason: null,
          scheduledFor: null,
          publishedAt: null,
          sourceSnapshot: {
            projectTitle: project.title,
            category: article.category,
            keywords: article.keywords,
            regeneratedAt: new Date().toISOString(),
          },
        },
      });

      await tx.blogGenerationLog.update({
        where: { id: log.id },
        data: {
          status: "SUCCESS",
          message: `Regenerated PENDING_REVIEW article (${wordCount} words)`,
          completedAt: new Date(),
        },
      });

      await recordAudit(tx, params.actor, {
        action: "BLOG_REGENERATED",
        entityType: "BlogPost",
        entityId: existing.id,
        summary: `Regenerated article "${post.title}" (${wordCount} words)`,
        metadata: { wordCount, status: "PENDING_REVIEW" },
      });

      return post;
    });

    return updated;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.blogGenerationLog.update({
      where: { id: log.id },
      data: {
        status: "FAILED",
        message,
        errorDetails: { error: message },
        completedAt: new Date(),
      },
    });
    throw new BlogAdminError(message, 500, "REGENERATION_FAILED");
  }
}
