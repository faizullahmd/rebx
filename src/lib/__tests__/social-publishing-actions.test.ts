import { describe, it, expect, vi, beforeEach } from "vitest";

// Ensure server-only doesn't throw in test runner
vi.mock("server-only", () => ({}));

// Mock requireRole and session
const mockAdmin = {
  id: 42,
  name: "Admin User",
  email: "admin@rebx.app",
  role: "ADMIN",
};

vi.mock("@/lib/session", () => ({
  requireRole: vi.fn(async (role: string) => {
    if (role !== "ADMIN") {
      throw new Error("Unauthorized");
    }
    return mockAdmin;
  }),
  requireUser: vi.fn(async () => mockAdmin),
  getCurrentUser: vi.fn(async () => mockAdmin),
}));

// In-memory mock database
interface MockDataStore {
  projects: Map<string, any>;
  renderJobs: Map<string, any>;
  accounts: Map<string, any>;
  publishJobs: Map<string, any>;
}

let store: MockDataStore;

function initMockStore(): MockDataStore {
  const projects = new Map<string, any>();
  projects.set("proj-1", {
    id: "proj-1",
    title: "Luxury Palm Villa Walkthrough",
    aspectRatio: "9:16",
    status: "READY",
  });
  projects.set("proj-landscape", {
    id: "proj-landscape",
    title: "Commercial Office Tower Tour",
    aspectRatio: "16:9",
    status: "READY",
  });

  const renderJobs = new Map<string, any>();
  renderJobs.set("render-1", {
    id: "render-1",
    projectId: "proj-1",
    status: "COMPLETED",
    outputStorageKey: "renders/proj-1/final-reel.mp4",
    outputMetadata: {
      format: "mp4",
      totalDurationSec: 45,
      width: 1080,
      height: 1920,
      aspectRatio: "9:16",
    },
    snapshot: {},
  });
  renderJobs.set("render-landscape", {
    id: "render-landscape",
    projectId: "proj-landscape",
    status: "COMPLETED",
    outputStorageKey: "renders/proj-landscape/final-landscape.mp4",
    outputMetadata: {
      format: "mp4",
      totalDurationSec: 120,
      width: 1920,
      height: 1080,
      aspectRatio: "16:9",
    },
    snapshot: {},
  });
  renderJobs.set("render-processing", {
    id: "render-processing",
    projectId: "proj-1",
    status: "PROCESSING",
    outputStorageKey: null,
    outputMetadata: null,
    snapshot: {},
  });

  const accounts = new Map<string, any>();
  accounts.set("acc-ig-1", {
    id: "acc-ig-1",
    platform: "INSTAGRAM",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "ig_page_123",
    platformAccountName: "Official REBX Instagram",
    platformAccountHandle: "@rebx_official",
    scopes: "instagram_business_basic,instagram_business_content_publishing",
    encryptedAccessToken: "enc_ig_token",
    tokenExpiresAt: new Date(Date.now() + 86400000), // tomorrow
    metadata: {},
  });
  accounts.set("acc-fb-1", {
    id: "acc-fb-1",
    platform: "FACEBOOK",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "fb_page_456",
    platformAccountName: "Official REBX Facebook Page",
    platformAccountHandle: "rebxofficial",
    scopes: "pages_show_list,pages_read_engagement,pages_manage_posts",
    encryptedAccessToken: "enc_fb_token",
    tokenExpiresAt: null, // indefinite
    metadata: {
      tasks: ["CREATE_CONTENT", "MANAGE", "MODERATE"],
    },
  });
  accounts.set("acc-yt-1", {
    id: "acc-yt-1",
    platform: "YOUTUBE",
    status: "CONNECTED",
    connectedByAdminId: 42,
    platformAccountId: "yt_channel_789",
    platformAccountName: "Official REBX Channel",
    platformAccountHandle: "@rebx_tv",
    scopes: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
    encryptedAccessToken: "enc_yt_token",
    encryptedRefreshToken: "enc_yt_refresh_token",
    tokenExpiresAt: new Date(Date.now() + 3600000), // 1 hour
    metadata: {},
  });

  const publishJobs = new Map<string, any>();

  return { projects, renderJobs, accounts, publishJobs };
}

// Mock Prisma
vi.mock("@/lib/prisma", () => ({
  prisma: {
    videoProject: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return store.projects.get(where.id) || null;
      }),
    },
    videoRenderJob: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return store.renderJobs.get(where.id) || null;
      }),
    },
    socialMediaAccount: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return store.accounts.get(where.id) || null;
      }),
    },
    socialPublishJob: {
      findMany: vi.fn(async ({ where }: any) => {
        const results: any[] = [];
        for (const job of store.publishJobs.values()) {
          if (where.initiatedByAdminId && job.initiatedByAdminId !== where.initiatedByAdminId) {
            continue;
          }
          if (where.id?.in && !where.id.in.includes(job.id)) {
            continue;
          }
          if (where.isDeleted !== undefined && job.isDeleted !== where.isDeleted) {
            continue;
          }
          results.push(job);
        }
        return results;
      }),
    },
  },
}));

// Mock data/social-publishing module
vi.mock("@/lib/data/social-publishing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/social-publishing")>();
  return {
    ...actual,
    getActivePublishJobForTarget: vi.fn(async (renderJobId: string, socialAccountId: string) => {
      for (const job of store.publishJobs.values()) {
        if (
          job.renderJobId === renderJobId &&
          job.socialAccountId === socialAccountId &&
          ["PENDING", "CLAIMED", "PROCESSING"].includes(job.status)
        ) {
          return job;
        }
      }
      return null;
    }),
    createSocialPublishJob: vi.fn(async (params: any) => {
      const account = store.accounts.get(params.socialAccountId);
      if (!account) {
        throw new Error(`Social account "${params.socialAccountId}" not found.`);
      }
      const existing = Array.from(store.publishJobs.values()).find(
        (j) => j.publishRequestId === params.publishRequestId
      );
      if (existing) {
        if (
          existing.projectId !== params.projectId ||
          existing.renderJobId !== params.renderJobId ||
          existing.socialAccountId !== params.socialAccountId ||
          existing.title !== params.title ||
          existing.caption !== (params.caption || null)
        ) {
          throw new Error(
            `publishRequestId "${params.publishRequestId}" already exists with conflicting parameters.`
          );
        }
        return existing;
      }
      const newJob = {
        id: `pub_job_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        publishRequestId: params.publishRequestId,
        initiatedByAdminId: params.adminId,
        projectId: params.projectId,
        renderJobId: params.renderJobId,
        socialAccountId: params.socialAccountId,
        historicalPlatform: account.platform,
        historicalAccountName: account.platformAccountName || account.platformAccountId,
        status: "PENDING",
        progress: 0,
        stage: "QUEUED",
        publishedUrl: null,
        platformPostId: null,
        currentAttemptNumber: 0,
        maxRetries: 3,
        createdAt: new Date(),
        completedAt: null,
        isDeleted: false,
        extraOptions: params.extraOptions,
        title: params.title,
        caption: params.caption,
        tags: params.tags,
      };
      store.publishJobs.set(newJob.id, newJob);
      return newJob;
    }),
  };
});

// Mock fs/promises for local asset checks
vi.mock("fs/promises", () => ({
  default: {
    stat: vi.fn(async () => ({ isFile: () => true, size: 1024 * 1024 * 5 })),
  },
}));

// Mock asset-service
vi.mock("@/lib/publishing-worker/asset-service", () => ({
  getPrivateVideoStudioDir: vi.fn(() => "C:\\mock\\storage\\private"),
  getPublishingStorageProvider: vi.fn(() => "spaces"),
}));

// Import after mocks
import {
  PublishingPreflightService,
  validateVideoAssetForPublishing,
  validateInstagramPublishTarget,
  validateFacebookPublishTarget,
  validateYouTubePublishTarget,
} from "@/lib/video-studio/publishing-preflight";
import {
  preflightPublishValidationAction,
  dispatchSocialPublishJobsAction,
  getPublishJobsStatusAction,
} from "@/lib/actions/social-publishing";
import { requireRole } from "@/lib/session";
import { createSocialPublishJob, getActivePublishJobForTarget } from "@/lib/data/social-publishing";

describe("REBX Phase 3D Step 2B — Preflight Validation & Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store = initMockStore();
  });

  /* ===================================================================
   * 1. Video Asset Validation
   * =================================================================== */
  describe("1. Video Asset Validation", () => {
    it("successfully validates a COMPLETED MP4 render job belonging to the project", async () => {
      const result = await validateVideoAssetForPublishing("proj-1", "render-1");
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.metadata).toBeDefined();
      expect(result.metadata?.format).toBe("mp4");
      expect(result.metadata?.aspectRatio).toBe("9:16");
      expect(result.metadata?.durationSec).toBe(45);
    });

    it("rejects when the project does not exist", async () => {
      const result = await validateVideoAssetForPublishing("non-existent-proj", "render-1");
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain("Video project with ID \"non-existent-proj\" was not found");
    });

    it("rejects when the render job does not exist", async () => {
      const result = await validateVideoAssetForPublishing("proj-1", "non-existent-render");
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain("Video render job with ID \"non-existent-render\" was not found");
    });

    it("rejects when the render job belongs to a different project", async () => {
      const result = await validateVideoAssetForPublishing("proj-landscape", "render-1");
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain("belongs to project \"proj-1\", not \"proj-landscape\"");
    });

    it("rejects when the render job status is not COMPLETED (e.g. PROCESSING)", async () => {
      const result = await validateVideoAssetForPublishing("proj-1", "render-processing");
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("Only COMPLETED renders can be published"))).toBe(true);
    });

    it("rejects when outputStorageKey contains directory traversal characters", async () => {
      const badJob = {
        id: "render-traversal",
        projectId: "proj-1",
        status: "COMPLETED",
        outputStorageKey: "../secret/file.mp4",
        outputMetadata: { format: "mp4" },
        snapshot: {},
      };
      store.renderJobs.set("render-traversal", badJob);

      const result = await validateVideoAssetForPublishing("proj-1", "render-traversal");
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("illegal path traversal characters"))).toBe(true);
    });
  });

  /* ===================================================================
   * 2. Instagram Reels Preflight Validation
   * =================================================================== */
  describe("2. Instagram Reels Preflight Validation", () => {
    it("validates successfully for an authorized account and 9:16 video", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateInstagramPublishTarget(
        42,
        "render-1",
        "acc-ig-1",
        { caption: "Stunning Palm Villa #luxury #realestate", tags: ["luxury", "realestate"] },
        videoResult
      );

      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.platform).toBe("INSTAGRAM");
      expect(result.accountName).toBe("Official REBX Instagram");
      expect(result.tokenStatus.storedTokenPresent).toBe(true);
    });

    it("rejects when the account is connected by a different administrator", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateInstagramPublishTarget(
        999, // different admin ID
        "render-1",
        "acc-ig-1",
        { caption: "Sample caption" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("connected by another administrator"))).toBe(true);
    });

    it("rejects when the account status is not CONNECTED", async () => {
      const account = store.accounts.get("acc-ig-1");
      account.status = "DISCONNECTED";

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateInstagramPublishTarget(
        42,
        "render-1",
        "acc-ig-1",
        { caption: "Sample caption" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("Instagram account is not connected"))).toBe(true);
    });

    it("rejects when required OAuth scope is missing", async () => {
      const account = store.accounts.get("acc-ig-1");
      account.scopes = "instagram_business_basic"; // missing instagram_business_content_publishing

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateInstagramPublishTarget(
        42,
        "render-1",
        "acc-ig-1",
        { caption: "Sample caption" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("missing required OAuth scope: instagram_business_content_publish"))).toBe(true);
    });

    it("rejects truncated/unrelated publish scope token", async () => {
      const account = store.accounts.get("acc-ig-1");
      account.scopes = "instagram_business_basic,instagram_business_content_pub";

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateInstagramPublishTarget(
        42,
        "render-1",
        "acc-ig-1",
        { caption: "Sample caption" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("missing required OAuth scope: instagram_business_content_publish"))).toBe(true);
    });

    it("rejects if caption exceeds 2200 characters", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const longCaption = "A".repeat(2201);
      const result = await validateInstagramPublishTarget(
        42,
        "render-1",
        "acc-ig-1",
        { caption: longCaption },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("exceeds maximum limit of 2,200 characters"))).toBe(true);
    });

    it("rejects if hashtags exceed 15", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const tags = Array.from({ length: 16 }, (_, i) => `tag${i}`);
      const result = await validateInstagramPublishTarget(
        42,
        "render-1",
        "acc-ig-1",
        { caption: "Valid caption", tags },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("maximum of 15 hashtags"))).toBe(true);
    });

    it("rejects if video aspect ratio is not 9:16 for Instagram Reels", async () => {
      const landscapeVideoResult = await validateVideoAssetForPublishing("proj-landscape", "render-landscape");
      const result = await validateInstagramPublishTarget(
        42,
        "render-landscape",
        "acc-ig-1",
        { caption: "Testing landscape" },
        landscapeVideoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("Instagram Reels requires 9:16 vertical or 1:1 square video"))).toBe(true);
    });

    it("detects active publishing lock and rejects concurrent duplicate publish", async () => {
      store.publishJobs.set("active-job-1", {
        id: "active-job-1",
        renderJobId: "render-1",
        socialAccountId: "acc-ig-1",
        status: "PROCESSING",
      });

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateInstagramPublishTarget(
        42,
        "render-1",
        "acc-ig-1",
        { caption: "Valid caption" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("An active publish job (active-job-1) is already in progress"))).toBe(true);
    });
  });

  /* ===================================================================
   * 3. Facebook Page Preflight Validation
   * =================================================================== */
  describe("3. Facebook Page Preflight Validation", () => {
    it("validates successfully with CREATE_CONTENT task and pages_manage_posts scope", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateFacebookPublishTarget(
        42,
        "render-1",
        "acc-fb-1",
        { title: "Facebook Reel Title", description: "Facebook page video description." },
        videoResult
      );

      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.platform).toBe("FACEBOOK");
      expect(result.tokenStatus.storedTokenPresent).toBe(true);
    });

    it("rejects when account metadata has MANAGE but lacks CREATE_CONTENT", async () => {
      const account = store.accounts.get("acc-fb-1");
      account.metadata = { tasks: ["MANAGE", "MODERATE"] }; // Missing CREATE_CONTENT

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateFacebookPublishTarget(
        42,
        "render-1",
        "acc-fb-1",
        { title: "Test Video" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("MANAGE alone or moderation tasks do not satisfy video publishing requirements"))).toBe(true);
    });

    it("rejects when Facebook tasks are missing or empty", async () => {
      const account = store.accounts.get("acc-fb-1");
      account.metadata = { tasks: [] };

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateFacebookPublishTarget(
        42,
        "render-1",
        "acc-fb-1",
        { title: "Test Video" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("missing verified Page tasks"))).toBe(true);
    });

    it("rejects when pages_manage_posts scope is missing", async () => {
      const account = store.accounts.get("acc-fb-1");
      account.scopes = "pages_show_list,pages_read_engagement"; // missing pages_manage_posts

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateFacebookPublishTarget(
        42,
        "render-1",
        "acc-fb-1",
        { title: "Test Video" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("missing required OAuth scope: pages_manage_posts"))).toBe(true);
    });

    it("rejects when Facebook description exceeds 5000 characters", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const longDesc = "X".repeat(5001);
      const result = await validateFacebookPublishTarget(
        42,
        "render-1",
        "acc-fb-1",
        { title: "Test", description: longDesc },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("cannot exceed 5,000 characters"))).toBe(true);
    });
  });

  /* ===================================================================
   * 4. YouTube Preflight Validation
   * =================================================================== */
  describe("4. YouTube Preflight Validation", () => {
    it("validates successfully with title, description, and upload scope", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateYouTubePublishTarget(
        42,
        "render-1",
        "acc-yt-1",
        {
          title: "Luxury Palm Villa Walkthrough",
          description: "Exclusive tour of beachfront estate.",
          tags: ["villa", "luxury", "realestate"],
          privacyStatus: "unlisted",
          selfDeclaredMadeForKids: false,
        },
        videoResult
      );

      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.platform).toBe("YOUTUBE");
      expect(result.warnings.some((w) => w.includes("YouTube Short"))).toBe(true); // 9:16 aspect ratio
    });

    it("rejects when required youtube.upload scope is missing", async () => {
      const account = store.accounts.get("acc-yt-1");
      account.scopes = "https://www.googleapis.com/auth/youtube.readonly";

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateYouTubePublishTarget(
        42,
        "render-1",
        "acc-yt-1",
        { title: "Tour" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("missing required permission: https://www.googleapis.com/auth/youtube.upload"))).toBe(true);
    });

    it("rejects when title is missing or empty", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateYouTubePublishTarget(
        42,
        "render-1",
        "acc-yt-1",
        { title: "   " },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("YouTube video title is required"))).toBe(true);
    });

    it("rejects when title exceeds 100 characters", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const longTitle = "T".repeat(101);
      const result = await validateYouTubePublishTarget(
        42,
        "render-1",
        "acc-yt-1",
        { title: longTitle },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("cannot exceed 100 characters"))).toBe(true);
    });

    it("rejects when combined tags length exceeds 500 characters", async () => {
      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const longTags = [
        "a".repeat(150),
        "b".repeat(150),
        "c".repeat(150),
        "d".repeat(100),
      ];
      const result = await validateYouTubePublishTarget(
        42,
        "render-1",
        "acc-yt-1",
        { title: "Valid Title", tags: longTags },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("Combined YouTube video tags cannot exceed 500 characters"))).toBe(true);
    });

    it("rejects if access token is expired AND refresh token is absent", async () => {
      const account = store.accounts.get("acc-yt-1");
      account.tokenExpiresAt = new Date(Date.now() - 10000); // expired
      account.encryptedRefreshToken = null; // no refresh token

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateYouTubePublishTarget(
        42,
        "render-1",
        "acc-yt-1",
        { title: "Valid Title" },
        videoResult
      );

      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes("expired and no refresh token is stored"))).toBe(true);
    });

    it("allows expired access token with warning if refresh token is present (worker refresh)", async () => {
      const account = store.accounts.get("acc-yt-1");
      account.tokenExpiresAt = new Date(Date.now() - 10000); // expired
      account.encryptedRefreshToken = "valid_refresh_token";

      const videoResult = await validateVideoAssetForPublishing("proj-1", "render-1");
      const result = await validateYouTubePublishTarget(
        42,
        "render-1",
        "acc-yt-1",
        { title: "Valid Title" },
        videoResult
      );

      expect(result.valid).toBe(true);
      expect(result.warnings.some((w) => w.includes("Background worker will proactively refresh it at publish time"))).toBe(true);
    });
  });

  /* ===================================================================
   * 5. X (Twitter) Deferral Validation
   * =================================================================== */
  describe("5. X (Twitter) Deferral Validation", () => {
    it("reports X target as invalid and clearly directs to manual sharing", async () => {
      const report = await PublishingPreflightService.validatePreflight({
        adminId: 42,
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "X",
            socialAccountId: "acc-x-1",
            content: { caption: "Tweet content" },
          },
        ],
      });

      expect(report.overallValid).toBe(false);
      const xResult = report.targets["X_acc-x-1"];
      expect(xResult).toBeDefined();
      expect(xResult.valid).toBe(false);
      expect(xResult.errors[0]).toContain("Automatic publishing to X (Twitter) is currently deferred");
      expect(xResult.errors[0]).toContain("manual sharing card");
    });
  });

  /* ===================================================================
   * 6. Server Action: preflightPublishValidationAction
   * =================================================================== */
  describe("6. preflightPublishValidationAction", () => {
    it("requires ADMIN role and rejects unauthorized users", async () => {
      (requireRole as any).mockRejectedValueOnce(new Error("Unauthorized: ADMIN role required"));

      const res = await preflightPublishValidationAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            content: { caption: "Test" },
          },
        ],
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain("ADMIN role required");
    });

    it("returns preflight report for multiple valid platforms", async () => {
      const res = await preflightPublishValidationAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            content: { caption: "Instagram Reel #villa" },
          },
          {
            platform: "FACEBOOK",
            socialAccountId: "acc-fb-1",
            content: { title: "FB Reel", description: "FB description" },
          },
          {
            platform: "YOUTUBE",
            socialAccountId: "acc-yt-1",
            content: { title: "YouTube Short", privacyStatus: "unlisted" },
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.report).toBeDefined();
      expect(res.report?.overallValid).toBe(true);
      expect(res.report?.video.valid).toBe(true);
      expect(Object.keys(res.report?.targets || {})).toHaveLength(3);
    });

    it("verifies zero external API calls are made during preflight", async () => {
      const fetchSpy = vi.spyOn(global, "fetch");

      await preflightPublishValidationAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            content: { caption: "Test" },
          },
        ],
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });
  });

  /* ===================================================================
   * 7. Server Action: dispatchSocialPublishJobsAction
   * =================================================================== */
  describe("7. dispatchSocialPublishJobsAction", () => {
    it("dispatches jobs independently to multiple targets and returns summaries", async () => {
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            content: { caption: "Instagram Reel #luxury" },
          },
          {
            platform: "FACEBOOK",
            socialAccountId: "acc-fb-1",
            content: { title: "Facebook Video", description: "Facebook page video" },
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.createdJobs).toHaveLength(2);
      expect(res.partialErrors).toHaveLength(0);
      expect(res.createdJobs[0].platform).toBe("INSTAGRAM");
      expect(res.createdJobs[0].status).toBe("PENDING");
      expect(res.createdJobs[1].platform).toBe("FACEBOOK");
      expect(res.createdJobs[1].status).toBe("PENDING");
    });

    it("handles partial failure: queues valid target while reporting error for invalid target", async () => {
      // Instagram target is valid; X target is deferred
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            content: { caption: "Instagram Reel #luxury" },
          },
          {
            platform: "X",
            socialAccountId: "acc-x-1",
            content: { caption: "Tweet content" },
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.createdJobs).toHaveLength(1);
      expect(res.createdJobs[0].platform).toBe("INSTAGRAM");
      expect(res.partialErrors).toHaveLength(1);
      expect(res.partialErrors[0].platform).toBe("X");
      expect(res.partialErrors[0].error).toContain("Automatic publishing to X (Twitter) is currently deferred");
    });

    it("preserves explicit selfDeclaredMadeForKids=true for YouTube", async () => {
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "YOUTUBE",
            socialAccountId: "acc-yt-1",
            content: {
              title: "YouTube Kids Tour",
              selfDeclaredMadeForKids: true,
            },
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.createdJobs).toHaveLength(1);

      const createdJob = Array.from(store.publishJobs.values()).find(
        (j) => j.id === res.createdJobs[0].jobId
      );
      expect(createdJob?.extraOptions?.selfDeclaredMadeForKids).toBe(true);
    });

    it("preserves explicit selfDeclaredMadeForKids=false for YouTube", async () => {
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "YOUTUBE",
            socialAccountId: "acc-yt-1",
            content: {
              title: "Luxury Estate Tour",
              selfDeclaredMadeForKids: false,
            },
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.createdJobs).toHaveLength(1);

      const createdJob = Array.from(store.publishJobs.values()).find(
        (j) => j.id === res.createdJobs[0].jobId
      );
      expect(createdJob?.extraOptions?.selfDeclaredMadeForKids).toBe(false);
    });

    it("does not default selfDeclaredMadeForKids when omitted for YouTube", async () => {
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "YOUTUBE",
            socialAccountId: "acc-yt-1",
            content: {
              title: "Luxury Estate Tour",
              // selfDeclaredMadeForKids omitted
            },
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.createdJobs).toHaveLength(1);

      const createdJob = Array.from(store.publishJobs.values()).find(
        (j) => j.id === res.createdJobs[0].jobId
      );
      expect(createdJob?.extraOptions?.selfDeclaredMadeForKids).toBeUndefined();
    });

    it("enforces idempotent job creation when the same publishRequestId is submitted", async () => {
      const customRequestId = "123e4567-e89b-12d3-a456-426614174000";

      const firstCall = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            publishRequestId: customRequestId,
            content: { caption: "First attempt" },
          },
        ],
      });

      expect(firstCall.success).toBe(true);
      const firstJobId = firstCall.createdJobs[0].jobId;

      // Replay identical publishRequestId
      const secondCall = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            publishRequestId: customRequestId,
            content: { caption: "First attempt" },
          },
        ],
      });

      expect(secondCall.success).toBe(true);
      expect(secondCall.createdJobs[0].jobId).toBe(firstJobId);
      expect(secondCall.createdJobs[0].publishRequestId).toBe(customRequestId);
    });

    it("rejects non-UUID publishRequestId format via Zod schema", async () => {
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            publishRequestId: "not-a-valid-uuid",
            content: { caption: "Invalid ID test" },
          },
        ],
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain("Invalid publishRequestId: must be a valid UUID format");
    });

    it("dispatches to Instagram, Facebook and YouTube simultaneously, assigning each platform a distinct unique UUID", async () => {
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            content: { caption: "Reel for IG #luxury" },
          },
          {
            platform: "FACEBOOK",
            socialAccountId: "acc-fb-1",
            content: { title: "FB Villa Tour", description: "Facebook page video description." },
          },
          {
            platform: "YOUTUBE",
            socialAccountId: "acc-yt-1",
            content: { title: "YouTube Villa Tour", description: "YouTube channel description." },
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.createdJobs).toHaveLength(3);
      expect(res.partialErrors).toHaveLength(0);

      const platforms = res.createdJobs.map((j) => j.platform);
      expect(platforms).toContain("INSTAGRAM");
      expect(platforms).toContain("FACEBOOK");
      expect(platforms).toContain("YOUTUBE");

      // Verify each platform received its own distinct UUID
      const requestIds = res.createdJobs.map((j) => j.publishRequestId);
      expect(new Set(requestIds).size).toBe(3);
      for (const id of requestIds) {
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      }
    });

    it("rejects request if caller provides duplicate publishRequestId across multiple platforms", async () => {
      const sharedRequestId = crypto.randomUUID();
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            publishRequestId: sharedRequestId,
            content: { caption: "Duplicate ID test 1" },
          },
          {
            platform: "FACEBOOK",
            socialAccountId: "acc-fb-1",
            publishRequestId: sharedRequestId,
            content: { title: "Duplicate ID test 2" },
          },
        ],
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain("Duplicate publishRequestId detected across targets");
    });

    it("ensures an independent platform failure (e.g. YouTube title error) does not block Instagram or Facebook", async () => {
      const res = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            content: { caption: "Reel caption #luxury" },
          },
          {
            platform: "FACEBOOK",
            socialAccountId: "acc-fb-1",
            content: { title: "Valid FB Title", description: "Facebook page video description." },
          },
          {
            platform: "YOUTUBE",
            socialAccountId: "acc-yt-1",
            content: { title: "   " }, // Invalid empty title
          },
        ],
      });

      expect(res.success).toBe(true);
      expect(res.createdJobs).toHaveLength(2); // Instagram and Facebook succeeded
      expect(res.partialErrors).toHaveLength(1); // YouTube failed
      expect(res.partialErrors[0].platform).toBe("YOUTUBE");
      expect(res.partialErrors[0].error).toContain("YouTube video title is required");

      const createdPlatforms = res.createdJobs.map((j) => j.platform);
      expect(createdPlatforms).toContain("INSTAGRAM");
      expect(createdPlatforms).toContain("FACEBOOK");
    });

    it("replays multi-platform publish request idempotently reusing original IDs without creating duplicate records", async () => {
      const igRequestId = crypto.randomUUID();
      const fbRequestId = crypto.randomUUID();
      const ytRequestId = crypto.randomUUID();

      const targets = [
        {
          platform: "INSTAGRAM" as const,
          socialAccountId: "acc-ig-1",
          publishRequestId: igRequestId,
          content: { caption: "Initial multi-platform reel" },
        },
        {
          platform: "FACEBOOK" as const,
          socialAccountId: "acc-fb-1",
          publishRequestId: fbRequestId,
          content: { title: "Initial FB Title", description: "Initial FB Description" },
        },
        {
          platform: "YOUTUBE" as const,
          socialAccountId: "acc-yt-1",
          publishRequestId: ytRequestId,
          content: { title: "Initial YT Title", description: "Initial YT Description" },
        },
      ];

      // First dispatch
      const initialDispatch = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets,
      });

      expect(initialDispatch.success).toBe(true);
      expect(initialDispatch.createdJobs).toHaveLength(3);
      const initialJobIds = initialDispatch.createdJobs.map((j) => j.jobId);
      const initialCount = store.publishJobs.size;

      // Replay identical dispatch with retained IDs (network retry scenario)
      const retryDispatch = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets,
      });

      expect(retryDispatch.success).toBe(true);
      expect(retryDispatch.createdJobs).toHaveLength(3);
      const retryJobIds = retryDispatch.createdJobs.map((j) => j.jobId);

      // Verify exact same job IDs returned
      expect(retryJobIds).toEqual(initialJobIds);

      // Verify no duplicate records created in the database store
      expect(store.publishJobs.size).toBe(initialCount);
    });

    it("rejects replay when an existing publishRequestId is reused with conflicting parameters", async () => {
      const reusedRequestId = crypto.randomUUID();

      // Initial dispatch
      const initial = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            publishRequestId: reusedRequestId,
            content: { caption: "Original Caption" },
          },
        ],
      });
      expect(initial.success).toBe(true);

      // Attempt replay with altered caption
      const conflicting = await dispatchSocialPublishJobsAction({
        projectId: "proj-1",
        renderJobId: "render-1",
        targets: [
          {
            platform: "INSTAGRAM",
            socialAccountId: "acc-ig-1",
            publishRequestId: reusedRequestId,
            content: { caption: "Conflicting Altered Caption" },
          },
        ],
      });

      expect(conflicting.createdJobs).toHaveLength(0);
      expect(conflicting.partialErrors).toHaveLength(1);
      expect(conflicting.partialErrors[0].error).toContain("conflicting parameters");
    });
  });

  /* ===================================================================
   * 8. Server Action: getPublishJobsStatusAction
   * =================================================================== */
  describe("8. getPublishJobsStatusAction", () => {
    it("returns sanitized status DTOs for the authenticated admin's jobs", async () => {
      // Seed a job
      const job = {
        id: "job-status-1",
        publishRequestId: "req-1",
        initiatedByAdminId: 42,
        historicalPlatform: "INSTAGRAM",
        status: "PUBLISHED",
        progress: 100,
        stage: "COMPLETE",
        publishedUrl: "https://www.instagram.com/reel/C3zY1234567/",
        platformPostId: "ig_media_987",
        currentAttemptNumber: 1,
        maxRetries: 3,
        createdAt: new Date(),
        completedAt: new Date(),
        isDeleted: false,
      };
      store.publishJobs.set("job-status-1", job);

      const res = await getPublishJobsStatusAction({
        jobIds: ["job-status-1"],
      });

      expect(res.success).toBe(true);
      expect(res.jobs).toHaveLength(1);
      const statusDto = res.jobs[0];
      expect(statusDto.id).toBe("job-status-1");
      expect(statusDto.platform).toBe("INSTAGRAM");
      expect(statusDto.status).toBe("PUBLISHED");
      expect(statusDto.publishedUrl).toBe("https://www.instagram.com/reel/C3zY1234567/");
      expect(statusDto.progress).toBe(100);

      // Verify no sensitive credentials leaked
      expect((statusDto as any).encryptedAccessToken).toBeUndefined();
      expect((statusDto as any).encryptedRefreshToken).toBeUndefined();
      expect((statusDto as any).extraOptions).toBeUndefined();
    });

    it("does not return jobs initiated by another administrator", async () => {
      // Seed a job by admin 999
      const foreignJob = {
        id: "job-other-admin",
        publishRequestId: "req-other",
        initiatedByAdminId: 999, // other admin
        historicalPlatform: "FACEBOOK",
        status: "PROCESSING",
        progress: 50,
        stage: "UPLOADING",
        publishedUrl: null,
        platformPostId: null,
        currentAttemptNumber: 1,
        maxRetries: 3,
        createdAt: new Date(),
        completedAt: null,
        isDeleted: false,
      };
      store.publishJobs.set("job-other-admin", foreignJob);

      const res = await getPublishJobsStatusAction({
        jobIds: ["job-other-admin"],
      });

      expect(res.success).toBe(true);
      expect(res.jobs).toHaveLength(0); // empty because admin 42 is not the owner
    });
  });
});
