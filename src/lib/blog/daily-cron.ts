import { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { publishAdminBlogPost } from "./admin";
import {
  generateBlogArticleFromProject,
  type GenerateArticleJsonFn,
  type GenerateBlogResult,
} from "./generator";
import type { GenerateImageFn, UploadImageFn } from "./images";

/**
 * Consistent site-wide calendar timezone matching REBX site-visit reminders:
 * Asia/Kolkata (UTC+05:30, no Daylight Saving Time).
 */
export const BLOG_CRON_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60 * 1000;
const MYSQL_CRON_LOCK_NAME = "rebx_daily_blog_cron";

export interface IstDayWindow {
  dayKey: string;
  dayStartUtc: Date;
  dayEndUtc: Date;
}

/**
 * Computes the UTC [start, end) boundaries for the current Asia/Kolkata calendar day,
 * independent of the host server's OS timezone.
 */
export function getIstDayWindow(now: Date = new Date()): IstDayWindow {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();

  const startShiftedMs = Date.UTC(year, month, day, 0, 0, 0, 0);
  const dayStartUtc = new Date(startShiftedMs - IST_OFFSET_MS);
  const dayEndUtc = new Date(dayStartUtc.getTime() + 24 * 60 * 60 * 1000);
  const dayKey = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return { dayKey, dayStartUtc, dayEndUtc };
}

export interface DedicatedAdvisoryLock {
  acquired: boolean;
  release: () => Promise<void>;
}

export type AcquireDedicatedLockFn = () => Promise<DedicatedAdvisoryLock>;

function buildSingleConnectionDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    parsed.searchParams.set("connection_limit", "1");
    return parsed.toString();
  } catch {
    return raw.includes("?")
      ? `${raw}&connection_limit=1`
      : `${raw}?connection_limit=1`;
  }
}

/**
 * Acquires a MySQL session-scoped advisory lock on a dedicated 1-connection
 * PrismaClient instance so GET_LOCK and RELEASE_LOCK always run on the exact
 * same physical MySQL connection, then disconnects that connection on release.
 */
async function defaultAcquireDedicatedLock(): Promise<DedicatedAdvisoryLock> {
  const singleConnUrl = buildSingleConnectionDatabaseUrl();
  const lockClient = singleConnUrl
    ? new PrismaClient({ datasources: { db: { url: singleConnUrl } } })
    : new PrismaClient();

  let lockHeld = false;

  const release = async () => {
    try {
      if (lockHeld) {
        await lockClient
          .$queryRawUnsafe(`SELECT RELEASE_LOCK('${MYSQL_CRON_LOCK_NAME}')`)
          .catch(() => undefined);
      }
    } finally {
      await lockClient.$disconnect().catch(() => undefined);
    }
  };

  try {
    await lockClient.$connect();
    const rows = await lockClient.$queryRawUnsafe<
      Array<{ acquired: number | bigint | null }>
    >(`SELECT GET_LOCK('${MYSQL_CRON_LOCK_NAME}', 0) AS acquired`);
    lockHeld = Number(rows?.[0]?.acquired ?? 0) === 1;

    if (!lockHeld) {
      await lockClient.$disconnect().catch(() => undefined);
      return { acquired: false, release: async () => undefined };
    }

    return { acquired: true, release };
  } catch (err) {
    await lockClient.$disconnect().catch(() => undefined);
    throw err;
  }
}

export interface DailyBlogCronResult {
  success: boolean;
  timezone: string;
  dayKey: string;
  lockAcquired: boolean;
  generation: {
    status: "CREATED" | "SKIPPED" | "FAILED";
    blogPostId?: string;
    slug?: string;
    logId?: string;
    code?: string;
    message: string;
  };
  scheduled: {
    checked: number;
    published: number;
    publishedIds: string[];
    failed: number;
    errors: Array<{ blogPostId: string; error: string }>;
  };
}

export async function runDailyBlogCron(options?: {
  now?: Date;
  acquireLockFn?: AcquireDedicatedLockFn;
  generateArticleJsonFn?: GenerateArticleJsonFn;
  generateImageFn?: GenerateImageFn;
  uploadImageFn?: UploadImageFn;
}): Promise<DailyBlogCronResult> {
  const now = options?.now ?? new Date();
  const { dayKey, dayStartUtc, dayEndUtc } = getIstDayWindow(now);
  const acquireLock = options?.acquireLockFn ?? defaultAcquireDedicatedLock;

  let lockHandle: DedicatedAdvisoryLock;
  try {
    lockHandle = await acquireLock();
  } catch (err) {
    const safeError =
      err instanceof Error ? err.message : "Failed to acquire cron advisory lock.";
    return {
      success: false,
      timezone: BLOG_CRON_TIMEZONE,
      dayKey,
      lockAcquired: false,
      generation: {
        status: "FAILED",
        code: "LOCK_ERROR",
        message: safeError,
      },
      scheduled: {
        checked: 0,
        published: 0,
        publishedIds: [],
        failed: 0,
        errors: [],
      },
    };
  }

  if (!lockHandle.acquired) {
    return {
      success: true,
      timezone: BLOG_CRON_TIMEZONE,
      dayKey,
      lockAcquired: false,
      generation: {
        status: "SKIPPED",
        code: "CONCURRENT_RUN",
        message: "Another daily-blog cron execution is already in progress.",
      },
      scheduled: {
        checked: 0,
        published: 0,
        publishedIds: [],
        failed: 0,
        errors: [],
      },
    };
  }

  try {
    // 1. Daily generation (at most 1 successful CRON generation per Asia/Kolkata day)
    let generationResult: GenerateBlogResult;
    const alreadyGeneratedToday = await prisma.blogGenerationLog.findFirst({
      where: {
        triggerType: "CRON",
        status: "SUCCESS",
        createdAt: {
          gte: dayStartUtc,
          lt: dayEndUtc,
        },
      },
      select: { id: true, blogPostId: true },
    });

    if (alreadyGeneratedToday) {
      generationResult = {
        status: "SKIPPED",
        blogPostId: alreadyGeneratedToday.blogPostId ?? undefined,
        code: "ALREADY_GENERATED_TODAY",
        message: `Daily blog article already generated for ${dayKey} (${BLOG_CRON_TIMEZONE}).`,
      };
    } else {
      generationResult = await generateBlogArticleFromProject({
        triggerType: "CRON",
        generateArticleJsonFn: options?.generateArticleJsonFn,
        generateImageFn: options?.generateImageFn,
        uploadImageFn: options?.uploadImageFn,
      });
    }

    // 2. Scheduled publishing (status = SCHEDULED and scheduledFor <= now)
    const dueScheduledPosts = await prisma.blogPost.findMany({
      where: {
        status: "SCHEDULED",
        scheduledFor: { lte: now },
      },
      orderBy: { scheduledFor: "asc" },
      select: { id: true },
    });

    const publishedIds: string[] = [];
    const errors: Array<{ blogPostId: string; error: string }> = [];

    for (const post of dueScheduledPosts) {
      try {
        await publishAdminBlogPost(post.id, null);
        publishedIds.push(post.id);
      } catch (err) {
        const safeMessage =
          err instanceof Error ? err.message : "Failed to publish scheduled article";
        errors.push({ blogPostId: post.id, error: safeMessage });
      }
    }

    return {
      success: generationResult.status !== "FAILED" && errors.length === 0,
      timezone: BLOG_CRON_TIMEZONE,
      dayKey,
      lockAcquired: true,
      generation: {
        status: generationResult.status,
        blogPostId: generationResult.blogPostId,
        slug: generationResult.slug,
        logId: generationResult.logId,
        code: generationResult.code,
        message: generationResult.message,
      },
      scheduled: {
        checked: dueScheduledPosts.length,
        published: publishedIds.length,
        publishedIds,
        failed: errors.length,
        errors,
      },
    };
  } finally {
    await lockHandle.release();
  }
}
