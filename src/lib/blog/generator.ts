import { GoogleGenAI } from "@google/genai";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getGeminiModelName } from "@/lib/video-studio/gemini";
import { extractAndParseJson } from "@/lib/video-studio/script-utils";
import {
  countBlogWords,
  estimateReadingTimeMinutes,
  generatedBlogArticleSchema,
  slugifyBlogTitle,
  validateArticleStructure,
  type GeneratedBlogArticle,
} from "./schemas";
import {
  findEligibleBlogSourceProjects,
  getEligibleBlogSourceProjectById,
  type EligibleSourceProject,
} from "./sources";
import {
  resolveAndPrepareBlogImages,
  type GenerateImageFn,
  type UploadImageFn,
} from "./images";

export type GenerateArticleJsonFn = (params: {
  systemInstruction: string;
  userPrompt: string;
  modelName: string;
}) => Promise<string>;

function buildBlogSystemInstruction(): string {
  return [
    "You are an expert Indian real estate editorial writer for REBX (Real Estate Broker Exchange).",
    "Convert the provided approved REBX Video Studio project into a helpful, educational blog article.",
    "Requirements:",
    "- Write approximately 700 to 800 words (targeting a 5-minute read) in simple, clear, readable English without filler.",
    "- Structure the Markdown content with: an interesting introduction, meaningful ## section headings, practical explanations with Indian real-estate examples, a useful tips or checklist section, a concise conclusion, and a natural REBX call-to-action such as [Explore verified listings](/listings) or [Watch property videos](/videos).",
    "- Tone: helpful and educational, NOT promotional throughout.",
    "- Do NOT invent legal, regulatory, financial, or property facts or guarantees.",
    "- Do NOT simply copy/repeat the video narration verbatim.",
    "- Return ONLY valid JSON matching the exact requested keys.",
  ].join("\n");
}

function buildBlogUserPrompt(project: EligibleSourceProject): string {
  const scenesText = project.scenes
    .map((s, idx) => {
      const parts = [
        `Scene ${idx + 1}: ${s.title}`,
        `Narration: ${s.narration}`,
        s.onScreenText ? `On-screen text: ${s.onScreenText}` : null,
        s.imagePrompt ? `Visual context: ${s.imagePrompt}` : null,
      ].filter(Boolean);
      return parts.join("\n");
    })
    .join("\n\n");

  return [
    `Video Title: ${project.title}`,
    project.topic ? `Topic: ${project.topic}` : null,
    `Category: ${project.category}`,
    project.summary ? `Summary: ${project.summary}` : null,
    "",
    "Scenes:",
    scenesText,
    "",
    "Return JSON with exactly these fields:",
    "{",
    '  "title": "SEO-friendly article title (10-120 chars)",',
    '  "seoTitle": "Meta SEO title (under 70 chars)",',
    '  "metaDescription": "Compelling meta description (120-160 chars)",',
    '  "excerpt": "2-sentence article summary",',
    '  "slug": "url-friendly-slug",',
    '  "category": "Real Estate Guides",',
    '  "tags": ["tag1", "tag2", "tag3"],',
    '  "keywords": ["keyword1", "keyword2", "keyword3"],',
    '  "content": "Full 700-800 word Markdown article (~5 min read) with ## headings, examples, checklist, conclusion, and REBX CTA...",',
    '  "imagePrompt": "Photorealistic Indian real estate editorial scene description"',
    "}",
  ]
    .filter((line) => line !== null)
    .join("\n");
}

async function defaultGenerateArticleJson(params: {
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

async function ensureUniqueSlug(preferredTitleOrSlug: string): Promise<string> {
  const base = slugifyBlogTitle(preferredTitleOrSlug);
  const existing = await prisma.blogPost.findUnique({
    where: { slug: base },
    select: { id: true },
  });
  if (!existing) return base;
  return `${base}-${Date.now().toString(36)}`;
}

export interface GenerateBlogResult {
  status: "CREATED" | "SKIPPED" | "FAILED";
  blogPostId?: string;
  slug?: string;
  logId?: string;
  code?: string;
  message: string;
}

export async function generateBlogArticleFromProject(params: {
  projectId?: string;
  triggerType?: "MANUAL" | "CRON" | "REGENERATE";
  attemptNumber?: number;
  generateArticleJsonFn?: GenerateArticleJsonFn;
  generateImageFn?: GenerateImageFn;
  uploadImageFn?: UploadImageFn;
}): Promise<GenerateBlogResult> {
  const triggerType = params.triggerType ?? "MANUAL";
  const attemptNumber = params.attemptNumber ?? 1;
  const modelName = getGeminiModelName();

  let targetProjectId = params.projectId?.trim();
  if (!targetProjectId) {
    const eligible = await findEligibleBlogSourceProjects(1);
    if (eligible.length === 0) {
      const log = await prisma.blogGenerationLog.create({
        data: {
          triggerType,
          status: "SKIPPED",
          attemptNumber,
          modelName,
          message: "No eligible APPROVED VideoProject with a PUBLISHED SocialPublishJob found.",
          completedAt: new Date(),
        },
      });
      return {
        status: "SKIPPED",
        logId: log.id,
        code: "NO_ELIGIBLE_SOURCE",
        message: "No eligible source video project available for blog generation.",
      };
    }
    targetProjectId = eligible[0].id;
  }

  const eligibility = await getEligibleBlogSourceProjectById(targetProjectId);
  if (!eligibility.ok) {
    const log = await prisma.blogGenerationLog.create({
      data: {
        sourceProjectId: targetProjectId,
        blogPostId: eligibility.existingBlogPostId ?? null,
        triggerType,
        status: "SKIPPED",
        attemptNumber,
        modelName,
        message: eligibility.reason,
        completedAt: new Date(),
      },
    });
    return {
      status: "SKIPPED",
      logId: log.id,
      blogPostId: eligibility.existingBlogPostId,
      code: eligibility.code,
      message: eligibility.reason,
    };
  }

  const { project, primarySocialJob } = eligibility;
  const log = await prisma.blogGenerationLog.create({
    data: {
      sourceProjectId: project.id,
      triggerType,
      status: "STARTED",
      attemptNumber,
      modelName,
      message: `Generating PENDING_REVIEW blog article from VideoProject ${project.id}`,
    },
  });

  try {
    const generateFn = params.generateArticleJsonFn ?? defaultGenerateArticleJson;
    const rawText = await generateFn({
      systemInstruction: buildBlogSystemInstruction(),
      userPrompt: buildBlogUserPrompt(project),
      modelName,
    });

    if (!rawText.trim()) {
      throw new Error("AI provider returned an empty response.");
    }

    const parsed = extractAndParseJson(rawText);
    if (!parsed.ok) {
      throw new Error(`AI response could not be parsed as JSON: ${parsed.error}`);
    }

    const validated = generatedBlogArticleSchema.safeParse(parsed.data);
    if (!validated.success) {
      const issue = validated.error.issues[0]?.message ?? "Invalid AI article schema.";
      throw new Error(`AI article validation failed: ${issue}`);
    }

    const article: GeneratedBlogArticle = validated.data;
    const structureCheck = validateArticleStructure(article);
    if (!structureCheck.valid) {
      throw new Error(structureCheck.issues.join(" "));
    }

    const wordCount = countBlogWords(article.content);
    const readingTimeMinutes = estimateReadingTimeMinutes(wordCount);
    const slug = await ensureUniqueSlug(article.slug || article.title);

    const media = await resolveAndPrepareBlogImages({
      projectId: project.id,
      articleTitle: article.title,
      scenes: project.scenes,
      fallbackImagePrompt: article.imagePrompt,
      generateImageFn: params.generateImageFn,
      uploadImageFn: params.uploadImageFn,
    });

    const createdPost = await prisma.blogPost.create({
      data: {
        slug,
        title: article.title,
        seoTitle: article.seoTitle,
        metaDescription: article.metaDescription,
        excerpt: article.excerpt,
        content: article.content,
        coverImageUrl: media.coverImageUrl,
        images: media.images as unknown as Prisma.InputJsonValue,
        tags: article.tags as unknown as Prisma.InputJsonValue,
        readingTimeMinutes,
        wordCount,
        status: "PENDING_REVIEW",
        sourceProjectId: project.id,
        sourceSocialJobId: primarySocialJob.id,
        sourceSnapshot: {
          projectTitle: project.title,
          category: article.category,
          keywords: article.keywords,
          socialPlatform: primarySocialJob.historicalPlatform,
          socialCompletedAt: primarySocialJob.completedAt?.toISOString() ?? null,
          sceneCount: project.scenes.length,
        },
      },
      select: { id: true, slug: true, status: true },
    });

    await prisma.blogGenerationLog.update({
      where: { id: log.id },
      data: {
        status: "SUCCESS",
        blogPostId: createdPost.id,
        message: `Created PENDING_REVIEW article (${wordCount} words)`,
        completedAt: new Date(),
      },
    });

    return {
      status: "CREATED",
      blogPostId: createdPost.id,
      slug: createdPost.slug,
      logId: log.id,
      message: `Article generated and saved as PENDING_REVIEW (${wordCount} words).`,
    };
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      await prisma.blogGenerationLog.update({
        where: { id: log.id },
        data: {
          status: "SKIPPED",
          message: `Duplicate sourceProjectId prevented for VideoProject ${project.id}.`,
          completedAt: new Date(),
        },
      });
      return {
        status: "SKIPPED",
        logId: log.id,
        code: "DUPLICATE_BLOG",
        message: `A blog article already exists for VideoProject ${project.id}.`,
      };
    }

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

    return {
      status: "FAILED",
      logId: log.id,
      code: "GENERATION_FAILED",
      message,
    };
  }
}

export async function retryFailedBlogGeneration(params: {
  logId: string;
  generateArticleJsonFn?: GenerateArticleJsonFn;
  generateImageFn?: GenerateImageFn;
  uploadImageFn?: UploadImageFn;
}): Promise<GenerateBlogResult> {
  const existingLog = await prisma.blogGenerationLog.findUnique({
    where: { id: params.logId },
    select: { id: true, status: true, sourceProjectId: true, attemptNumber: true },
  });

  if (!existingLog) {
    return {
      status: "SKIPPED",
      code: "NOT_FOUND",
      message: `Generation log ${params.logId} not found.`,
    };
  }

  if (existingLog.status !== "FAILED") {
    return {
      status: "SKIPPED",
      logId: existingLog.id,
      code: "INVALID_RETRY_STATE",
      message: `Only FAILED generation logs can be retried (current status: ${existingLog.status}).`,
    };
  }

  if (!existingLog.sourceProjectId) {
    return {
      status: "SKIPPED",
      logId: existingLog.id,
      code: "MISSING_SOURCE_PROJECT",
      message: "Failed log has no associated sourceProjectId.",
    };
  }

  return generateBlogArticleFromProject({
    projectId: existingLog.sourceProjectId,
    triggerType: "MANUAL",
    attemptNumber: existingLog.attemptNumber + 1,
    generateArticleJsonFn: params.generateArticleJsonFn,
    generateImageFn: params.generateImageFn,
    uploadImageFn: params.uploadImageFn,
  });
}
