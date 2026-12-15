"use server";

import crypto from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import {
  createSocialPublishJob,
  cancelPublishJob,
  retryFailedPublishJob,
  type SocialPlatform,
  type SocialPublishJobStatus,
} from "@/lib/data/social-publishing";
import {
  PublishingPreflightService,
  type PublishingPreflightReport,
} from "@/lib/video-studio/publishing-preflight";

export { PublishingPreflightService, type PublishingPreflightReport };

/* =====================================================================
 * Zod Input Validation Schemas
 * ===================================================================== */

const targetContentSchema = z.object({
  title: z.string().trim().optional(),
  caption: z.string().trim().optional(),
  description: z.string().trim().optional(),
  tags: z.array(z.string().trim()).optional().default([]),
  categoryId: z.string().trim().optional(),
  privacyStatus: z.enum(["public", "unlisted", "private"]).optional(),
  selfDeclaredMadeForKids: z.boolean().optional(),
});

const preflightPublishValidationInputSchema = z.object({
  projectId: z.string().trim().min(1, "Project ID is required."),
  renderJobId: z.string().trim().min(1, "Render job ID is required."),
  targets: z
    .array(
      z.object({
        platform: z.enum(["INSTAGRAM", "FACEBOOK", "YOUTUBE", "X"]),
        socialAccountId: z.string().trim().min(1, "Social account ID is required."),
        content: targetContentSchema.default({ tags: [] }),
      })
    )
    .min(1, "At least one target platform must be selected."),
});

const dispatchSocialPublishJobsInputSchema = z.object({
  projectId: z.string().trim().min(1, "Project ID is required."),
  renderJobId: z.string().trim().min(1, "Render job ID is required."),
  targets: z
    .array(
      z.object({
        platform: z.enum(["INSTAGRAM", "FACEBOOK", "YOUTUBE", "X"]),
        socialAccountId: z.string().trim().min(1, "Social account ID is required."),
        publishRequestId: z
          .string()
          .uuid("Invalid publishRequestId: must be a valid UUID format.")
          .optional(),
        content: targetContentSchema.default({ tags: [] }),
      })
    )
    .min(1, "At least one target platform must be selected.")
    .refine(
      (targets) => {
        const providedIds = targets
          .map((t) => t.publishRequestId)
          .filter((id): id is string => Boolean(id));
        return new Set(providedIds).size === providedIds.length;
      },
      {
        message:
          "Duplicate publishRequestId detected across targets. Each target platform must receive its own unique publishRequestId.",
      }
    ),
});

const getPublishJobsStatusInputSchema = z.object({
  jobIds: z.array(z.string().trim().min(1)).min(1, "At least one job ID is required.").max(50),
});

export type PreflightPublishValidationInput = z.input<typeof preflightPublishValidationInputSchema>;
export type DispatchSocialPublishJobsInput = z.input<typeof dispatchSocialPublishJobsInputSchema>;

/* =====================================================================
 * Action 1: Preflight Validation Action
 * ===================================================================== */

export async function preflightPublishValidationAction(
  input: PreflightPublishValidationInput
): Promise<{
  success: boolean;
  error?: string;
  report?: PublishingPreflightReport;
}> {
  try {
    const admin = await requireRole("ADMIN");

    const validated = preflightPublishValidationInputSchema.safeParse(input);
    if (!validated.success) {
      return {
        success: false,
        error: validated.error.issues[0]?.message || "Invalid input parameters.",
      };
    }

    const { projectId, renderJobId, targets } = validated.data;

    const report = await PublishingPreflightService.validatePreflight({
      adminId: admin.id,
      projectId,
      renderJobId,
      targets: targets.map((t) => ({
        platform: t.platform as SocialPlatform,
        socialAccountId: t.socialAccountId,
        content: t.content,
      })),
    });

    return {
      success: true,
      report,
    };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to perform preflight validation.",
    };
  }
}

/* =====================================================================
 * Action 2: Dispatch Publishing Jobs Action
 * ===================================================================== */

export interface DispatchedJobSummary {
  jobId: string;
  platform: SocialPlatform;
  status: SocialPublishJobStatus;
  accountName: string;
  publishRequestId: string;
}

export interface PartialPublishError {
  platform: SocialPlatform;
  socialAccountId: string;
  error: string;
}

export async function dispatchSocialPublishJobsAction(
  input: DispatchSocialPublishJobsInput
): Promise<{
  success: boolean;
  message: string;
  createdJobs: DispatchedJobSummary[];
  partialErrors: PartialPublishError[];
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    const validated = dispatchSocialPublishJobsInputSchema.safeParse(input);
    if (!validated.success) {
      return {
        success: false,
        message: "Validation failed.",
        createdJobs: [],
        partialErrors: [],
        error: validated.error.issues[0]?.message || "Invalid input parameters.",
      };
    }

    const { projectId, renderJobId, targets } = validated.data;

    const createdJobs: DispatchedJobSummary[] = [];
    const partialErrors: PartialPublishError[] = [];

    // Process each target platform independently to preserve partial success
    for (const target of targets) {
      const platform = target.platform as SocialPlatform;
      const socialAccountId = target.socialAccountId;

      // 1. Explicit rejection for X (Twitter)
      if (platform === "X") {
        partialErrors.push({
          platform: "X",
          socialAccountId,
          error:
            "Automatic publishing to X (Twitter) is currently deferred. Please use the manual sharing card in the Video Studio project editor.",
        });
        continue;
      }

      try {
        // 2. Re-run server-side preflight verification for this target
        const preflight = await PublishingPreflightService.validatePreflight({
          adminId: admin.id,
          projectId,
          renderJobId,
          targets: [
            {
              platform,
              socialAccountId,
              publishRequestId: target.publishRequestId,
              content: target.content,
            },
          ],
        });

        const targetKey = `${platform}_${socialAccountId}`;
        const targetReport = preflight.targets[targetKey];

        if (!preflight.video.valid) {
          partialErrors.push({
            platform,
            socialAccountId,
            error: preflight.video.errors.join("; ") || "Video asset failed preflight validation.",
          });
          continue;
        }

        if (!targetReport || !targetReport.valid) {
          partialErrors.push({
            platform,
            socialAccountId,
            error:
              targetReport?.errors?.join("; ") ||
              `Account or content failed preflight validation for ${platform}.`,
          });
          continue;
        }

        // 3. Assign or preserve UUID publishRequestId
        const publishRequestId = target.publishRequestId || crypto.randomUUID();

        // 4. Structure platform-specific payload parameters
        let title = target.content.title?.trim() || "";
        let caption = target.content.caption?.trim() || "";
        const tags = Array.isArray(target.content.tags) ? target.content.tags : [];
        const extraOptions: Record<string, unknown> = {};

        if (platform === "INSTAGRAM") {
          // Instagram caption is primary
          if (!caption && title) {
            caption = title;
          }
          if (!title) {
            title = caption || "Instagram Reel";
          }
        } else if (platform === "FACEBOOK") {
          // Facebook title + description
          if (!title && caption) {
            title = caption;
          }
          if (!title) {
            title = "Facebook Video";
          }
          if (target.content.description) {
            extraOptions.description = target.content.description.trim();
          } else if (caption) {
            extraOptions.description = caption;
          }
        } else if (platform === "YOUTUBE") {
          // YouTube title (required) + description + tags + privacyStatus + categoryId
          if (!title) {
            title = "YouTube Video";
          }
          const description = target.content.description || caption || "";
          extraOptions.description = description;
          extraOptions.privacyStatus = target.content.privacyStatus || "private";
          extraOptions.categoryId = target.content.categoryId || "22";

          // Made for Kids: Explicit boolean preservation (never defaulted)
          if (typeof target.content.selfDeclaredMadeForKids === "boolean") {
            extraOptions.selfDeclaredMadeForKids = target.content.selfDeclaredMadeForKids;
          }
        }

        // 5. Invoke data layer createSocialPublishJob
        const job = await createSocialPublishJob({
          publishRequestId,
          adminId: admin.id,
          projectId,
          renderJobId,
          socialAccountId,
          title,
          caption: (platform === "YOUTUBE" ? (target.content.description || caption) : caption) || null,
          tags: tags.length > 0 ? tags : null,
          extraOptions: Object.keys(extraOptions).length > 0 ? extraOptions : null,
        });

        createdJobs.push({
          jobId: job.id,
          platform: job.historicalPlatform,
          status: job.status,
          accountName: job.historicalAccountName,
          publishRequestId: job.publishRequestId,
        });
      } catch (targetErr: any) {
        partialErrors.push({
          platform,
          socialAccountId,
          error: targetErr?.message || `Failed to create publishing job for ${platform}.`,
        });
      }
    }

    const allSuccessful = createdJobs.length > 0 && partialErrors.length === 0;
    const partialSuccess = createdJobs.length > 0 && partialErrors.length > 0;

    let message = "Failed to queue any publishing jobs.";
    if (allSuccessful) {
      message = `Successfully queued ${createdJobs.length} publishing job(s) for background processing.`;
    } else if (partialSuccess) {
      message = `Queued ${createdJobs.length} job(s), but ${partialErrors.length} platform(s) encountered errors.`;
    }

    return {
      success: createdJobs.length > 0,
      message,
      createdJobs,
      partialErrors,
    };
  } catch (error: any) {
    return {
      success: false,
      message: "An unexpected error occurred during dispatch.",
      createdJobs: [],
      partialErrors: [],
      error: error?.message || "Failed to dispatch publishing jobs.",
    };
  }
}

/* =====================================================================
 * Action 3: Get Publishing Jobs Status Action
 * ===================================================================== */

export interface SafePublishJobStatusDto {
  id: string;
  platform: SocialPlatform;
  status: SocialPublishJobStatus;
  progress: number;
  stage: string | null;
  publishedUrl: string | null;
  platformPostId: string | null;
  currentAttemptNumber: number;
  maxRetries: number;
  createdAt: string;
  completedAt: string | null;
}

export async function getPublishJobsStatusAction(
  input: { jobIds: string[] }
): Promise<{
  success: boolean;
  jobs: SafePublishJobStatusDto[];
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    const validated = getPublishJobsStatusInputSchema.safeParse(input);
    if (!validated.success) {
      return {
        success: false,
        error: validated.error.issues[0]?.message || "Invalid job IDs supplied.",
        jobs: [],
      };
    }

    const { jobIds } = validated.data;

    // Filter strictly by initiatedByAdminId to preserve administrator ownership
    const jobs = await prisma.socialPublishJob.findMany({
      where: {
        id: { in: jobIds },
        initiatedByAdminId: admin.id,
        isDeleted: false,
      },
      select: {
        id: true,
        historicalPlatform: true,
        status: true,
        progress: true,
        stage: true,
        publishedUrl: true,
        platformPostId: true,
        currentAttemptNumber: true,
        maxRetries: true,
        createdAt: true,
        completedAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const safeDtos: SafePublishJobStatusDto[] = jobs.map((j) => ({
      id: j.id,
      platform: j.historicalPlatform,
      status: j.status,
      progress: j.progress,
      stage: j.stage,
      publishedUrl: j.publishedUrl,
      platformPostId: j.platformPostId,
      currentAttemptNumber: j.currentAttemptNumber,
      maxRetries: j.maxRetries,
      createdAt: j.createdAt.toISOString(),
      completedAt: j.completedAt ? j.completedAt.toISOString() : null,
    }));

    return {
      success: true,
      jobs: safeDtos,
    };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to retrieve publishing job status.",
      jobs: [],
    };
  }
}

/* =====================================================================
 * Action 4: Cancel Pending Publishing Job Action
 * ===================================================================== */

const cancelPublishJobInputSchema = z.object({
  jobId: z.string().trim().min(1, "A publishing job ID is required.").max(128),
});

/**
 * Cancels a publishing job that has not been claimed by a worker yet (status PENDING).
 * Jobs already claimed, processing, published, failed or in an unknown outcome cannot be
 * cancelled here; the data layer rejects them.
 */
export async function cancelPublishJobAction(
  input: { jobId: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const admin = await requireRole("ADMIN");

    const validated = cancelPublishJobInputSchema.safeParse(input);
    if (!validated.success) {
      return {
        success: false,
        error: validated.error.issues[0]?.message || "Invalid publishing job ID.",
      };
    }

    await cancelPublishJob({
      jobId: validated.data.jobId,
      adminId: admin.id,
      reason: "CANCELLED_BY_ADMIN",
    });

    return { success: true };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to cancel the publishing job.",
    };
  }
}

/**
 * Re-queues a FAILED publishing job so the worker tries it again. Only FAILED jobs are
 * accepted; the data layer re-acquires the active lock and refuses if another job for the
 * same video and account is already active.
 */
export async function retryPublishJobAction(
  input: { jobId: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const admin = await requireRole("ADMIN");

    const validated = cancelPublishJobInputSchema.safeParse(input);
    if (!validated.success) {
      return {
        success: false,
        error: validated.error.issues[0]?.message || "Invalid publishing job ID.",
      };
    }

    await retryFailedPublishJob({ jobId: validated.data.jobId, adminId: admin.id });

    return { success: true };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to retry the publishing job.",
    };
  }
}
