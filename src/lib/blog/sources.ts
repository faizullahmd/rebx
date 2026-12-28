import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export const eligibleProjectInclude = {
  scenes: {
    orderBy: [{ order: "asc" }, { position: "asc" }],
    select: {
      id: true,
      order: true,
      title: true,
      narration: true,
      onScreenText: true,
      imagePrompt: true,
      imageUrl: true,
      imagePath: true,
    },
  },
  socialPublishJobs: {
    where: {
      status: "PUBLISHED",
      isDeleted: false,
    },
    orderBy: { completedAt: "desc" },
    take: 5,
    select: {
      id: true,
      historicalPlatform: true,
      completedAt: true,
      contentSnapshot: true,
    },
  },
  blogPost: {
    select: { id: true, slug: true, status: true },
  },
} satisfies Prisma.VideoProjectInclude;

export type EligibleSourceProject = Prisma.VideoProjectGetPayload<{
  include: typeof eligibleProjectInclude;
}>;

/**
 * Lists approved VideoProjects that have at least one PUBLISHED, non-deleted
 * SocialPublishJob and have not yet been converted into a BlogPost.
 */
export async function findEligibleBlogSourceProjects(limit = 20): Promise<EligibleSourceProject[]> {
  return prisma.videoProject.findMany({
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
    include: eligibleProjectInclude,
    orderBy: [{ approvedAt: "asc" }, { createdAt: "asc" }],
    take: Math.min(50, Math.max(1, limit)),
  });
}

export type SourceEligibilityResult =
  | {
      ok: true;
      project: EligibleSourceProject;
      primarySocialJob: EligibleSourceProject["socialPublishJobs"][number];
    }
  | {
      ok: false;
      code: "NOT_FOUND" | "NOT_APPROVED" | "NO_PUBLISHED_SOCIAL_JOB" | "DUPLICATE_BLOG";
      reason: string;
      existingBlogPostId?: string;
    };

/**
 * Validates that a specific VideoProject is eligible for blog generation.
 */
export async function getEligibleBlogSourceProjectById(
  projectId: string
): Promise<SourceEligibilityResult> {
  const project = await prisma.videoProject.findUnique({
    where: { id: projectId },
    include: eligibleProjectInclude,
  });

  if (!project) {
    return {
      ok: false,
      code: "NOT_FOUND",
      reason: `VideoProject ${projectId} was not found.`,
    };
  }

  if (project.blogPost) {
    return {
      ok: false,
      code: "DUPLICATE_BLOG",
      reason: `A blog article already exists for VideoProject ${projectId}.`,
      existingBlogPostId: project.blogPost.id,
    };
  }

  if (project.status !== "APPROVED") {
    return {
      ok: false,
      code: "NOT_APPROVED",
      reason: `VideoProject ${projectId} status is ${project.status}; must be APPROVED.`,
    };
  }

  const primarySocialJob = project.socialPublishJobs[0];
  if (!primarySocialJob) {
    return {
      ok: false,
      code: "NO_PUBLISHED_SOCIAL_JOB",
      reason: `VideoProject ${projectId} has no successfully PUBLISHED SocialPublishJob.`,
    };
  }

  return { ok: true, project, primarySocialJob };
}
