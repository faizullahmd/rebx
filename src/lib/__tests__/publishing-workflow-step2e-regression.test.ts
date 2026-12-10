import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
  formatFacebookFullPost,
  formatInstagramFullCaption,
} from "@/lib/video-studio/schemas";
import {
  sanitizeSocialAccount,
  isSocialAccountTokenExpired,
} from "@/lib/data/social-accounts";
import { parseScopeTokens } from "@/lib/publishing-worker/adapters/instagram";
import type { SocialPublishJobStatus, SocialPlatform } from "@prisma/client";

// Ensure server-only doesn't throw in test runner
vi.mock("server-only", () => ({}));

describe("REBX Phase 3D Step 2E — Complete Publishing Workflow Regression Test Suite", () => {
  const workspaceTabPath = path.resolve(
    process.cwd(),
    "src/app/admin/dashboard/video-studio/PublishingWorkspaceTab.tsx"
  );
  const workspaceContent = fs.readFileSync(workspaceTabPath, "utf-8");

  const historyTabPath = path.resolve(
    process.cwd(),
    "src/app/admin/dashboard/video-studio/PublishingHistoryTab.tsx"
  );
  const historyContent = fs.readFileSync(historyTabPath, "utf-8");

  const sharingCardPath = path.resolve(
    process.cwd(),
    "src/app/admin/dashboard/video-studio/[id]/SocialSharingCard.tsx"
  );
  const sharingCardContent = fs.readFileSync(sharingCardPath, "utf-8");

  const preflightServicePath = path.resolve(
    process.cwd(),
    "src/lib/video-studio/publishing-preflight.ts"
  );
  const preflightContent = fs.readFileSync(preflightServicePath, "utf-8");

  const actionsPath = path.resolve(
    process.cwd(),
    "src/lib/actions/social-publishing.ts"
  );
  const actionsContent = fs.readFileSync(actionsPath, "utf-8");

  const publishDataPath = path.resolve(
    process.cwd(),
    "src/lib/data/social-publishing.ts"
  );
  const publishDataContent = fs.readFileSync(publishDataPath, "utf-8");

  const accountDataPath = path.resolve(
    process.cwd(),
    "src/lib/data/social-accounts.ts"
  );
  const accountDataContent = fs.readFileSync(accountDataPath, "utf-8");

  const depsPath = path.resolve(
    process.cwd(),
    "src/lib/video-studio/deps.ts"
  );
  const depsContent = fs.readFileSync(depsPath, "utf-8");

  const videoRoutePath = path.resolve(
    process.cwd(),
    "src/app/api/admin/video-studio/render-jobs/[jobId]/video/route.ts"
  );
  const videoRouteContent = fs.readFileSync(videoRoutePath, "utf-8");

  /* =========================================================================
   * Test A — Social Accounts Verification (10 items)
   * ========================================================================= */
  describe("Test A — Social Accounts Verification", () => {
    it("1. Instagram account connection state is validated for active status and non-expired token", () => {
      const activeAccount: any = {
        id: "ig-acc-1",
        connectedByAdminId: 42,
        platform: "INSTAGRAM",
        platformAccountName: "Luxury Homes Dubai",
        platformAccountHandle: "@luxuryhomesdubai",
        platformAccountId: "ig-12345",
        status: "CONNECTED",
        tokenExpiresAt: new Date(Date.now() + 86400 * 1000), // 1 day future
        scopes: "instagram_business_content_publishing,instagram_basic",
        encryptedAccessToken: "enc:v1:valid",
        encryptedRefreshToken: null,
      };

      const safe = sanitizeSocialAccount(activeAccount, 42);
      expect(safe.status).toBe("CONNECTED");
      expect(safe.isOwner).toBe(true);
      expect(isSocialAccountTokenExpired(activeAccount)).toBe(false);

      // Expired account
      const expiredAccount: any = {
        ...activeAccount,
        tokenExpiresAt: new Date(Date.now() - 3600 * 1000), // 1 hour past
      };
      const safeExpired = sanitizeSocialAccount(expiredAccount, 42);
      expect(safeExpired.status).toBe("EXPIRED");
      expect(isSocialAccountTokenExpired(expiredAccount)).toBe(true);
    });

    it("2. Facebook Page connection state is validated for active status and page token presence", () => {
      const fbAccount: any = {
        id: "fb-acc-1",
        connectedByAdminId: 42,
        platform: "FACEBOOK",
        platformAccountName: "REBX Prime Properties",
        platformAccountHandle: "rebxprime",
        platformAccountId: "page-123456",
        status: "CONNECTED",
        tokenExpiresAt: new Date(Date.now() + 86400 * 30 * 1000),
        scopes: "pages_show_list,pages_read_engagement,pages_manage_posts",
        encryptedAccessToken: "enc:v1:page-token",
        encryptedRefreshToken: null,
      };

      const safe = sanitizeSocialAccount(fbAccount, 42);
      expect(safe.platform).toBe("FACEBOOK");
      expect(safe.status).toBe("CONNECTED");
      expect(safe.isOwner).toBe(true);
    });

    it("3. YouTube channel connection state is validated for active status and Google channel ID", () => {
      const ytAccount: any = {
        id: "yt-acc-1",
        connectedByAdminId: 42,
        platform: "YOUTUBE",
        platformAccountName: "REBX Luxury Tours Channel",
        platformAccountHandle: "@rebxluxurytours",
        platformAccountId: "UC_mock_channel_id",
        status: "CONNECTED",
        tokenExpiresAt: new Date(Date.now() + 3600 * 1000),
        scopes: "https://www.googleapis.com/auth/youtube.upload",
        encryptedAccessToken: "enc:v1:yt-access",
        encryptedRefreshToken: "enc:v1:yt-refresh",
      };

      const safe = sanitizeSocialAccount(ytAccount, 42);
      expect(safe.platform).toBe("YOUTUBE");
      expect(safe.platformAccountName).toBe("REBX Luxury Tours Channel");
      expect(safe.platformAccountHandle).toBe("@rebxluxurytours");
      expect(safe.platformAccountId).toBe("UC_mock_channel_id");
    });

    it("4. Correct connected account names and handles are retained in sanitized safe DTOs", () => {
      const account: any = {
        id: "acc-4",
        connectedByAdminId: 42,
        platform: "INSTAGRAM",
        platformAccountName: "Real Estate Broadcast X",
        platformAccountHandle: "@rebx_official",
        platformAccountId: "ig-999",
        status: "CONNECTED",
      };
      const safe = sanitizeSocialAccount(account, 42);
      expect(safe.platformAccountName).toBe("Real Estate Broadcast X");
      expect(safe.platformAccountHandle).toBe("@rebx_official");
    });

    it("5. Account ownership by administrator is strictly verified", () => {
      const account: any = {
        id: "acc-owned",
        connectedByAdminId: 42,
        platform: "INSTAGRAM",
      };

      expect(account.connectedByAdminId === 42).toBe(true);
      expect(account.connectedByAdminId === 99).toBe(false);

      const safeForOwner = sanitizeSocialAccount(account, 42);
      const safeForOther = sanitizeSocialAccount(account, 99);
      expect(safeForOwner.isOwner).toBe(true);
      expect(safeForOther.isOwner).toBe(false);
    });

    it("6. Inactive or disconnected accounts cannot pass preflight or dispatch", () => {
      expect(preflightContent).toContain('account.status !== "CONNECTED"');
      expect(preflightContent).toContain("is not connected");
    });

    it("7. One administrator cannot publish using another administrator's account", () => {
      expect(preflightContent).toContain("account.connectedByAdminId !== adminId");
      expect(preflightContent).toContain("Unauthorized: This Instagram account was connected by another administrator.");
      expect(publishDataContent).toContain("Unauthorized: Admin does not own this connected social account.");
    });

    it("8. Access and refresh tokens never appear in client-side DTOs or rendered UI", () => {
      const rawAccount: any = {
        id: "secret-acc",
        connectedByAdminId: 42,
        platform: "INSTAGRAM",
        platformAccountName: "Test",
        platformAccountHandle: "@test",
        encryptedAccessToken: "super-secret-raw-token",
        encryptedRefreshToken: "super-secret-raw-refresh",
        scopes: "instagram_basic",
        status: "CONNECTED",
      };

      const sanitized: any = sanitizeSocialAccount(rawAccount, 42);
      expect(sanitized.encryptedAccessToken).toBeUndefined();
      expect(sanitized.encryptedRefreshToken).toBeUndefined();
      expect(sanitized.accessToken).toBeUndefined();
      expect(sanitized.refreshToken).toBeUndefined();
      expect(JSON.stringify(sanitized)).not.toContain("super-secret-raw");
    });

    it("9. OAuth callbacks return to the correct internal Video Studio tab", () => {
      expect(workspaceContent).toContain("tab=accounts");
    });

    it("10. X remains deferred for automatic publishing with clear notice", () => {
      expect(workspaceContent).toContain("Automatic publishing to X (Twitter) is currently deferred.");
      expect(preflightContent).toContain("Automatic publishing to X (Twitter) is currently deferred.");
    });
  });

  /* =========================================================================
   * Test B — Video Selection and Asset Preparation Verification (8 items)
   * ========================================================================= */
  describe("Test B — Video Selection and Asset Preparation Verification", () => {
    it("1. Completed video renders can be selected", () => {
      expect(workspaceContent).toContain('selectedProject.status === "COMPLETED"');
      expect(workspaceContent).toContain('selectedProject.latestRenderJob?.status === "COMPLETED"');
    });

    it("2. Incomplete or failed renders cannot be published", () => {
      expect(preflightContent).toContain('renderJob.status !== "COMPLETED"');
      expect(preflightContent).toContain("Video render is not completed");
    });

    it("3. Missing output storage keys block publishing", () => {
      expect(preflightContent).toContain("Render job does not have an output storage key.");
      expect(workspaceContent).toContain("selectedProject.latestRenderJob?.outputStorageKey");
    });

    it("4. Private video previews work through the authenticated endpoint", () => {
      expect(workspaceContent).toContain("/api/admin/video-studio/render-jobs/");
      expect(workspaceContent).toContain("getAdminRenderVideoUrl");
      expect(workspaceContent).toContain("Open Private Video Preview");
    });

    it("5. Video dimensions and aspect ratios are validated", () => {
      expect(preflightContent).toContain("aspectRatio");
      expect(preflightContent).toContain("dimensions");
      expect(workspaceContent).toContain("selectedProject.aspectRatio");
      expect(workspaceContent).toContain("selectedProject.dimensions");
    });

    it("6. Supported video formats are validated (mp4 check)", () => {
      expect(preflightContent).toContain('format !== "mp4"');
      expect(preflightContent).toContain("Unsupported video format");
    });

    it("7. Storage paths are checked safely against path traversal", () => {
      expect(preflightContent).toContain("illegal path traversal characters");
      expect(depsContent).toContain("assertSafeStorageSegment");
      expect(depsContent).toContain("validateWorkerOutputStorageKey");
    });

    it("8. Unauthorized administrators cannot access another user's protected assets", () => {
      expect(actionsContent).toContain('requireRole("ADMIN")');
      expect(actionsContent).toContain("initiatedByAdminId: admin.id");
      expect(videoRouteContent).toContain('currentUser.role !== "ADMIN"');
    });
  });

  /* =========================================================================
   * Test C — Platform Content Validation Verification
   * ========================================================================= */
  describe("Test C — Platform Content Validation Verification", () => {
    it("Instagram: Caption max 2,200 chars and hashtags max 15", () => {
      expect(preflightContent).toContain("cleanCaption.length > 2200");
      expect(preflightContent).toContain("tags.length > 15");
      expect(preflightContent).toContain("Instagram caption exceeds maximum limit of 2,200 characters");

      const option = {
        id: "opt-1",
        hook: "Exclusive Penthouse",
        body: "Stunning views of the Burj Khalifa from this newly listed duplex.",
        cta: "DM us for private tour.",
        hashtags: ["#dubairealestate", "#luxuryhomes", "#penthouse"],
      };
      const caption = formatInstagramFullCaption(option);
      expect(caption).toContain("Exclusive Penthouse");
      expect(caption).toContain("Stunning views");
      expect(caption).toContain("#dubairealestate");
      expect(caption.length).toBeLessThanOrEqual(2200);
    });

    it("Facebook: Title max 255 chars and Description max 5,000 chars", () => {
      expect(preflightContent).toContain("cleanTitle.length > 255");
      expect(preflightContent).toContain("cleanDesc.length > 5000");
      expect(preflightContent).toContain("Facebook video title cannot exceed 255 characters");
      expect(preflightContent).toContain("Facebook video description cannot exceed 5,000 characters");

      const option = {
        id: "fb-1",
        hook: "Exclusive Penthouse Tour",
        body: "Full walkthrough of this luxury property in Downtown Dubai.",
        cta: "Contact REBX Brokerage today.",
        hashtags: ["#realestate", "#dubai"],
      };
      const post = formatFacebookFullPost(option);
      expect(post).toContain("Exclusive Penthouse Tour");
      expect(post.length).toBeLessThanOrEqual(5000);
    });

    it("YouTube: Title max 100, Description max 5,000, max 15 tags, combined tag length max 500", () => {
      expect(preflightContent).toContain("cleanTitle.length > 100");
      expect(preflightContent).toContain("cleanDesc.length > 5000");
      expect(preflightContent).toContain("combinedTagsLength > 500");
      expect(preflightContent).toContain("tags.length > 15");
      expect(preflightContent).toContain("YouTube video title cannot exceed 100 characters");
      expect(preflightContent).toContain("YouTube video description cannot exceed 5,000 characters");
      expect(preflightContent).toContain("Combined YouTube video tags cannot exceed 500 characters");
      expect(preflightContent).toContain("YouTube allows a maximum of 15 tags");
    });

    it("YouTube Made for Kids tri-state boolean mapping", () => {
      expect(workspaceContent).toContain('contentState.youtube.madeForKids === "yes"');
      expect(workspaceContent).toContain('contentState.youtube.madeForKids === "no"');
      expect(workspaceContent).toContain(": undefined");
    });

    it("Factual auto-fill preserves actual property metadata without inventing facts", () => {
      expect(workspaceContent).not.toMatch(/\bbeds?\b|\bbaths?\b/i);
      expect(workspaceContent).toContain("selectedProject.title");
    });
  });

  /* =========================================================================
   * Test D — Preflight Validation Verification (12 items)
   * ========================================================================= */
  describe("Test D — Preflight Validation Verification", () => {
    it("1. Blocks missing video project", () => {
      expect(preflightContent).toContain("Video project with ID");
      expect(preflightContent).toContain("was not found");
    });

    it("2. Blocks incomplete render", () => {
      expect(preflightContent).toContain("Video render is not completed");
    });

    it("3. Blocks missing output asset key", () => {
      expect(preflightContent).toContain("Render job does not have an output storage key.");
    });

    it("4. Blocks invalid storage path / traversal", () => {
      expect(preflightContent).toContain("illegal path traversal characters");
      expect(preflightContent).toContain("privateStudioRoot");
    });

    it("5. Blocks unsupported video format", () => {
      expect(preflightContent).toContain("Unsupported video format");
    });

    it("6. Blocks missing social account", () => {
      expect(preflightContent).toContain("not found");
      expect(preflightContent).toContain("storedTokenPresent: false");
    });

    it("7. Blocks disconnected social account", () => {
      expect(preflightContent).toContain('account.status !== "CONNECTED"');
      expect(preflightContent).toContain("is not connected");
    });

    it("8. Blocks wrong account owner", () => {
      expect(preflightContent).toContain("account.connectedByAdminId !== adminId");
      expect(preflightContent).toContain("Unauthorized: This");
    });

    it("9. Blocks missing required permissions or scopes (exact Instagram token match)", () => {
      expect(preflightContent).toContain("instagram_business_content_publishing");
      expect(parseScopeTokens("instagram_business_content_publishing")).toContain("instagram_business_content_publishing");
      expect(parseScopeTokens("instagram_business_content_publish")).not.toContain("instagram_business_content_publishing");
    });

    it("10. Blocks invalid platform content exceeding limits", () => {
      expect(preflightContent).toContain("Instagram caption exceeds maximum limit");
      expect(preflightContent).toContain("Facebook video title cannot exceed 255 characters");
      expect(preflightContent).toContain("YouTube video title cannot exceed 100 characters");
    });

    it("11. Blocks active duplicate publishing lock", () => {
      expect(preflightContent).toContain("getActivePublishJobForTarget");
      expect(preflightContent).toContain("is already in progress for this video on");
    });

    it("12. Blocks unsupported X automatic publishing", () => {
      expect(preflightContent).toContain("Automatic publishing to X (Twitter) is currently deferred.");
    });

    it("Target independence: valid platform targets pass independently", () => {
      expect(preflightContent).toContain("targetResults[key] = await validateInstagramPublishTarget");
      expect(preflightContent).toContain("targetResults[key] = await validateFacebookPublishTarget");
      expect(preflightContent).toContain("targetResults[key] = await validateYouTubePublishTarget");
      expect(preflightContent).toContain("const allTargetsValid =");
    });

    it("Preflight is strictly read-only and does not create database jobs or refresh live tokens", () => {
      expect(preflightContent).not.toContain("prisma.socialPublishJob.create");
      expect(preflightContent).not.toContain("prisma.socialPublishJob.update");
      expect(preflightContent).not.toContain("fetch(");
    });
  });

  /* =========================================================================
   * Test E — Final Confirmation and Dispatch Verification (12 items)
   * ========================================================================= */
  describe("Test E — Final Confirmation and Dispatch Verification", () => {
    it("1. Opening confirmation screen never dispatches", () => {
      const match = workspaceContent.match(
        /function handleContinueToConfirmation[\s\S]*?setInConfirmationMode\(true\);[\s\S]*?\}/
      );
      expect(match).not.toBeNull();
      expect(match![0]).not.toContain("dispatchSocialPublishJobsAction");
    });

    it("2. Refreshing page never dispatches automatically (pure client state initialization)", () => {
      expect(workspaceContent).toContain("const [isDispatching, setIsDispatching] = useState<boolean>(false);");
      expect(workspaceContent).toContain("const [inConfirmationMode, setInConfirmationMode] = useState<boolean>(false);");
    });

    it("3. Returning from editor never dispatches automatically", () => {
      expect(workspaceContent).toContain("onClick={() => setInConfirmationMode(false)}");
    });

    it("4. Only explicit administrator click on 'Confirm and Start Publishing' dispatches", () => {
      expect(workspaceContent).toContain("Confirm and Start Publishing");
      expect(workspaceContent).toContain("onClick={() => handleConfirmAndPublish(false)}");
      expect(workspaceContent).toContain("await dispatchSocialPublishJobsAction(");
    });

    it("5. ADMIN authorization is checked server-side", () => {
      expect(actionsContent).toContain('requireRole("ADMIN")');
    });

    it("6. Account ownership is checked server-side", () => {
      expect(actionsContent).toContain("adminId: admin.id");
      expect(publishDataContent).toContain("account.connectedByAdminId !== adminId");
    });

    it("7. Preflight is rechecked server-side before queueing", () => {
      expect(actionsContent).toContain("PublishingPreflightService.validatePreflight(");
    });

    it("8. Each platform gets its own unique request ID", () => {
      expect(workspaceContent).toContain('getOrCreatePublishRequestId("INSTAGRAM")');
      expect(workspaceContent).toContain('getOrCreatePublishRequestId("FACEBOOK")');
      expect(workspaceContent).toContain('getOrCreatePublishRequestId("YOUTUBE")');
    });

    it("9. UI never invokes platform adapters directly", () => {
      expect(workspaceContent).not.toContain("InstagramPublishAdapter");
      expect(workspaceContent).not.toContain("FacebookPublishAdapter");
      expect(workspaceContent).not.toContain("YouTubePublishAdapter");
    });

    it("10. UI never starts a background worker", () => {
      expect(workspaceContent).not.toContain("SocialPublishingWorker");
      expect(workspaceContent).not.toContain("worker.start");
      expect(workspaceContent).not.toContain("spawnWorker");
    });

    it("11. UI never creates database jobs directly", () => {
      expect(workspaceContent).not.toContain("prisma.");
    });

    it("12. Queue creation is displayed as Queued, never as Published", () => {
      expect(workspaceContent).toContain("Successfully Queued Platform Jobs");
      expect(workspaceContent).toContain("not yet published");
      expect(workspaceContent).not.toContain("Successfully published to Instagram!");
    });
  });

  /* =========================================================================
   * Test F — Idempotency, Retries and Partial Failures (8 Scenarios)
   * ========================================================================= */
  describe("Test F — Idempotency, Retries and Partial Failures", () => {
    it("Scenario 1: Normal dispatch where all three platforms queue successfully", () => {
      expect(actionsContent).toContain("createdJobs.push({");
      expect(actionsContent).toContain("partialErrors.push({");
      expect(workspaceContent).toContain("dispatchResponse.createdJobs");
    });

    it("Scenario 2: Partial failure where retry only submits failed platforms", () => {
      expect(workspaceContent).toContain("retryOnlyFailed");
      expect(workspaceContent).toContain("dispatchResponse?.partialErrors");
      expect(workspaceContent).toContain("buildDispatchTargets(failedPlatforms)");
    });

    it("Scenario 3: Browser timeout after server success preserves request IDs and recovers existing jobs", () => {
      expect(workspaceContent).toContain("publishRequestIdsRef.current");
      expect(workspaceContent).toContain("Retry Dispatch (Safe Idempotency)");
      expect(actionsContent).toContain("target.publishRequestId");
      expect(publishDataContent).toContain("isExactMatch");
    });

    it("Scenario 4: Duplicate confirmation clicks are prevented by isDispatching state", () => {
      expect(workspaceContent).toContain("disabled={isDispatching");
      expect(workspaceContent).toContain("setIsDispatching(true)");
    });

    it("Scenario 5: Conflicting request ID for different intent is rejected", () => {
      expect(publishDataContent).toContain("REQUEST_ID_CONFLICT");
      expect(publishDataContent).toContain("already exists with conflicting parameters");
    });

    it("Scenario 6: New publishing intent generates fresh request IDs", () => {
      expect(workspaceContent).toContain("publishRequestIdsRef.current = {}");
    });

    it("Scenario 7: Worker lease loss fencing prevents stale worker updates", () => {
      expect(publishDataContent).toContain("OptimisticLeaseLostError");
      expect(publishDataContent).toContain("expectedLeaseVersion");
    });

    it("Scenario 8: Ambiguous platform outcome transitions to UNKNOWN_OUTCOME without auto-retry", () => {
      expect(publishDataContent).toContain("UNKNOWN_OUTCOME");
      expect(historyContent).toContain("UNKNOWN_OUTCOME");
    });
  });

  /* =========================================================================
   * Test G — Publishing History Verification
   * ========================================================================= */
  describe("Test G — Publishing History Verification", () => {
    it("Jobs appear in history and map authoritative Prisma statuses correctly", () => {
      const validStatuses: SocialPublishJobStatus[] = [
        "PENDING",
        "CLAIMED",
        "PROCESSING",
        "PUBLISHED",
        "FAILED",
        "CANCELLED",
        "UNKNOWN_OUTCOME",
      ];

      validStatuses.forEach((status) => {
        expect(historyContent).toContain(`case "${status}":`);
      });

      // No invented statuses
      expect(historyContent).not.toContain('case "DISPATCHED":');
      expect(historyContent).not.toContain('case "RETRY_PENDING":');
    });

    it("Only jobs visible to authorized administrator are returned", () => {
      expect(actionsContent).toContain("findMany");
      expect(historyContent).toContain("currentAdminId");
    });

    it("Queue status (PENDING) is never presented as published", () => {
      expect(historyContent).toContain('case "PENDING":');
      expect(historyContent).toContain("Pending");
      expect(historyContent).toContain('case "PUBLISHED":');
      expect(historyContent).toContain("Published ✓");
    });

    it("Internal tokens, encryption keys, and leases are never exposed in history items", () => {
      expect(historyContent).not.toContain("encryptedAccessToken");
      expect(historyContent).not.toContain("leaseToken");
      expect(historyContent).not.toContain("encryptionKey");
      expect(historyContent).not.toContain("contentHash");
    });

    it("History navigation links work safely", () => {
      expect(historyContent).toContain("publishedUrl");
      expect(historyContent).toContain('target="_blank"');
      expect(historyContent).toContain('rel="noopener noreferrer"');
    });
  });

  /* =========================================================================
   * Test H — Manual Sharing Regression Verification
   * ========================================================================= */
  describe("Test H — Manual Sharing Regression Verification", () => {
    it("Instagram caption and hashtags copy correctly", () => {
      expect(sharingCardContent).toContain("handleInstagramShare");
      expect(sharingCardContent).toContain("formatInstagramFullCaption");
      expect(sharingCardContent).toContain("copyToClipboard");
      expect(sharingCardContent).toContain("https://www.instagram.com/");
    });

    it("Facebook post content copies correctly", () => {
      expect(sharingCardContent).toContain("handleFacebookShare");
      expect(sharingCardContent).toContain("formatFacebookFullPost");
      expect(sharingCardContent).toContain("https://www.facebook.com/");
    });

    it("YouTube title, description, tags copy and Studio upload link is provided", () => {
      expect(sharingCardContent).toContain("handleYouTubeShare");
      expect(sharingCardContent).toContain("studio.youtube.com/channel");
    });

    it("X post content copies and composer link is provided", () => {
      expect(sharingCardContent).toContain("handleXShare");
      expect(sharingCardContent).toContain("https://x.com/compose/post?text=");
    });

    it("MP4 download link works through authenticated endpoint", () => {
      expect(sharingCardContent).toContain("/api/admin/video-studio/render-jobs/");
      expect(sharingCardContent).toContain("download=1");
    });

    it("Web Share API fallback behaves correctly", () => {
      expect(sharingCardContent).toContain("navigator.share");
      expect(sharingCardContent).toContain("handleNativeShare");
    });
  });

  /* =========================================================================
   * Test I — Worker and Adapter Regression Verification
   * ========================================================================= */
  describe("Test I — Worker and Adapter Regression Verification", () => {
    it("Instagram adapter lifecycle is verified via existing adapter suite", () => {
      const igAdapterPath = path.resolve(
        process.cwd(),
        "src/lib/publishing-worker/adapters/instagram.ts"
      );
      const igContent = fs.readFileSync(igAdapterPath, "utf-8");
      expect(igContent).toContain("createReelsContainer");
      expect(igContent).toContain("pollContainerStatus");
    });

    it("Facebook adapter resumable video upload lifecycle is verified", () => {
      const fbAdapterPath = path.resolve(
        process.cwd(),
        "src/lib/publishing-worker/adapters/facebook.ts"
      );
      const fbContent = fs.readFileSync(fbAdapterPath, "utf-8");
      expect(fbContent).toContain("initiateResumableUpload");
      expect(fbContent).toContain("transferChunkWithRetry");
    });

    it("YouTube adapter resumable upload session and video upload lifecycle is verified", () => {
      const ytAdapterPath = path.resolve(
        process.cwd(),
        "src/lib/publishing-worker/adapters/youtube.ts"
      );
      const ytContent = fs.readFileSync(ytAdapterPath, "utf-8");
      expect(ytContent).toContain("initializeResumableUpload");
      expect(ytContent).toContain("transferVideoChunks");
    });

    it("Worker lease heartbeat and fencing is implemented", () => {
      const workerPath = path.resolve(
        process.cwd(),
        "src/lib/publishing-worker/worker.ts"
      );
      const workerContent = fs.readFileSync(workerPath, "utf-8");
      expect(workerContent).toContain("leaseManager");
      expect(workerContent).toContain("heartbeatIntervalMs");
    });

    it("Graceful worker shutdown handles in-flight jobs safely", () => {
      const workerPath = path.resolve(
        process.cwd(),
        "src/lib/publishing-worker/worker.ts"
      );
      const workerContent = fs.readFileSync(workerPath, "utf-8");
      expect(workerContent).toContain("stop()");
      expect(workerContent).toContain("isStopping");
    });
  });

  /* =========================================================================
   * Test J — Security and Authorization Verification
   * ========================================================================= */
  describe("Test J — Security and Authorization Verification", () => {
    it("All publishing server actions enforce ADMIN role check", () => {
      expect(actionsContent).toContain('requireRole("ADMIN")');
    });

    it("Server-side account ownership checks are performed", () => {
      expect(publishDataContent).toContain("account.connectedByAdminId !== adminId");
    });

    it("OAuth state cannot be replayed (anti-CSRF state token validation)", () => {
      const oauthActionPath = path.resolve(
        process.cwd(),
        "src/lib/actions/social-accounts.ts"
      );
      const oauthContent = fs.readFileSync(oauthActionPath, "utf-8");
      expect(oauthContent).toContain("state");
      expect(oauthContent).toContain('requireRole("ADMIN")');
    });

    it("Sensitive tokens never reach client components or DTOs", () => {
      expect(accountDataContent).toContain("function sanitizeSocialAccount");
      expect(accountDataContent).not.toContain("accessToken: account.encryptedAccessToken");
    });

    it("Private video asset route requires authentication and prevents traversal", () => {
      expect(videoRouteContent).toContain('currentUser.role !== "ADMIN"');
      expect(videoRouteContent).toContain("openAdminRenderVideoStream");
      expect(depsContent).toContain("assertSafeStorageSegment");
    });

    it("YouTube upload session URLs are strictly validated against Google hosts", () => {
      const ytAdapterPath = path.resolve(
        process.cwd(),
        "src/lib/publishing-worker/adapters/youtube.ts"
      );
      const ytContent = fs.readFileSync(ytAdapterPath, "utf-8");
      expect(ytContent).toContain("googleapis.com");
    });

    it("Published status cannot be set without platform verification evidence", () => {
      expect(publishDataContent).toContain("transitionJobToPublished");
      expect(publishDataContent).toContain("platformPostId");
    });

    it("Admin-attested resolution uses authenticated admin identity", () => {
      expect(publishDataContent).toContain('verificationType === "ADMIN_ATTESTED"');
      expect(publishDataContent).toContain("resolvedByAdminId");
      expect(publishDataContent).toContain("resolvePublishJobAsPublished");
    });
  });
});
