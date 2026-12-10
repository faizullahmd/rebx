import { describe, it, expect, vi, beforeEach } from "vitest";

// Ensure server-only doesn't throw in test runner
vi.mock("server-only", () => ({}));

vi.mock("@/auth", () => ({
  auth: vi.fn(),
  handlers: {},
  signIn: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/lib/session", () => ({
  requireUser: vi.fn(),
  requireRole: vi.fn(),
  getCurrentUser: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    socialMediaAccount: {
      update: vi.fn(async ({ data }: any) => data),
    },
    socialPublishAttempt: {
      findFirst: vi.fn(async () => null),
    },
  },
}));

vi.mock("@/lib/security/meta-oauth", () => ({
  DEFAULT_META_GRAPH_API_VERSION: "v27.0",
  getMetaConfig: vi.fn(() => ({
    appId: "mock-meta-app-id",
    appSecret: "mock-meta-app-secret",
    graphApiVersion: "v27.0",
    instagramRedirectUri: "http://localhost:3000/api/admin/social/meta/instagram/callback",
    facebookRedirectUri: "http://localhost:3000/api/admin/social/meta/facebook/callback",
  })),
}));

import {
  FacebookPublishAdapter,
  FacebookPublishError,
  FacebookTokenError,
  FacebookPermissionError,
  FacebookRateLimitError,
  FacebookVideoValidationError,
  FacebookProcessingError,
  isValidFacebookPermalinkUrl,
  normalizeFacebookPermalinkUrl,
  sanitizeLogMessage,
} from "@/lib/publishing-worker/adapters/facebook";
import {
  AmbiguousPublishError,
  PublishRetryableError,
  WorkerExecutionError,
} from "@/lib/publishing-worker/types";
import type { PublishContext } from "@/lib/publishing-worker/types";
import { encryptToken } from "@/lib/security/encryption";
import { prisma } from "@/lib/prisma";
import {
  PublishingAdapterRegistry,
  createDefaultAdapterRegistry,
} from "@/lib/publishing-worker/adapter-registry";

describe("REBX Phase 3C Step 3 — Facebook Page Video Publishing Adapter", () => {
  let mockContext: PublishContext;
  let abortController: AbortController;
  const sampleVideoBuffer = Buffer.alloc(512 * 1024, "a"); // 512 KB video

  beforeEach(() => {
    vi.clearAllMocks();
    abortController = new AbortController();

    mockContext = {
      job: {
        id: "job_fb_1",
        publishRequestId: "req_fb_1",
        activeLockKey: "render_1_acc_fb_1",
        contentHash: "hash_fb_123",
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_fb_1",
        initiatedByAdminId: 42,
        historicalPlatform: "FACEBOOK",
        historicalAccountName: "Official REBX Facebook Page",
        historicalAccountHandle: "Official Page",
        historicalAdminName: "Alice Admin",
        historicalAdminEmail: "alice@rebx.app",
        historicalProjectTitle: "Luxury Palm Villa",
        historicalVideoDuration: 45,
        historicalVideoAspectRatio: "16:9",
        contentSnapshot: {
          title: "Luxury Palm Villa Walkthrough",
          description: "Exclusive 4K tour of the beachfront villa in Palm Jumeirah.",
          tags: ["luxury", "realestate", "dubai"],
          videoUrl: "https://nyc3.digitaloceanspaces.com/rebx-media/renders/villa.mp4",
        },
        status: "CLAIMED",
        verificationType: null,
        platformPostId: null,
        publishedUrl: null,
        currentAttemptNumber: 1,
        progress: 25,
        stage: "CLAIMED",
        leaseVersion: 1,
        leaseExpiresAt: new Date(Date.now() + 300000),
        lastHeartbeatAt: new Date(),
        retryCount: 0,
        maxRetries: 3,
        workerId: "worker-fb-1",
        isDeleted: false,
        startedAt: new Date(),
        completedAt: null,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      attempt: {
        id: "attempt_fb_1",
        jobId: "job_fb_1",
        attemptNumber: 1,
        workerId: "worker-fb-1",
        status: "CLAIMED",
        dispatchOperation: null,
        dispatchedAt: null,
        platformExternalId: null,
        encryptedSessionData: null,
        errorMessage: null,
        errorDetails: null,
        platformPostId: null,
        publishedUrl: null,
        startedAt: new Date(),
        completedAt: null,
      },
      account: {
        id: "acc_fb_1",
        platform: "FACEBOOK",
        status: "CONNECTED",
        connectedByAdminId: 42,
        platformAccountId: "109283746554", // Facebook Page ID
        platformAccountName: "Official REBX Page",
        platformAccountHandle: "Real Estate Page",
        encryptedAccessToken: encryptToken("valid-facebook-page-access-token"),
        encryptedRefreshToken: null,
        tokenExpiresAt: null, // Page tokens do not expire until revoked
        scopes: "pages_show_list,pages_read_engagement,pages_manage_posts",
        metadata: {
          category: "Real Estate",
          tasks: ["CREATE_CONTENT", "MANAGE", "MODERATE"],
          tokenType: "page_access_token",
        },
        disconnectedAt: null,
        connectedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      asset: {
        provider: "local",
        assetUrl: "https://nyc3.digitaloceanspaces.com/rebx-media/renders/villa.mp4",
        localFilePath: "C:/tmp/rebx-media/villa.mp4",
        contentLengthBytes: 512 * 1024,
        format: "mp4",
        durationSec: 45,
        aspectRatio: "16:9",
      },
      decryptedAccessToken: "valid-facebook-page-access-token",
      signal: abortController.signal,
      updateProgress: vi.fn(async () => {}),
      recordDispatch: vi.fn(async (_op: string) => {}),
      recordSession: vi.fn(async (_externalId?: string | null, _sessionData?: Record<string, unknown> | string | null) => {}),
    };
  });

  /* =====================================================================
   * 1. Successful Resumable Upload Workflow
   * ===================================================================== */

  it("Scenario 1: Executes complete Facebook Page Video resumable upload workflow (Start -> Transfer -> Finish -> Verify)", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      // Phase A: Start
      if (urlStr.includes("/109283746554/videos") && init?.body?.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_session_9988",
            video_id: "fb_vid_112233",
            start_offset: "0",
            end_offset: String(512 * 1024),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      // Phase B: Transfer
      if (urlStr.includes("/109283746554/videos") && init?.body instanceof FormData) {
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      // Phase C: Finish
      if (urlStr.includes("/109283746554/videos") && init?.body?.toString().includes("upload_phase=finish")) {
        return new Response(
          JSON.stringify({
            success: true,
            id: "fb_vid_112233",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      // Phase D: Verification
      if (urlStr.includes("/fb_vid_112233?fields=id,status,permalink_url,published")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_112233",
            published: true,
            status: {
              video_status: "ready",
              uploading_phase: { status: "complete" },
              processing_phase: { status: "complete" },
            },
            permalink_url: "https://www.facebook.com/109283746554/videos/fb_vid_112233/",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ error: { message: "Unexpected URL: " + urlStr } }), { status: 400 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => sampleVideoBuffer,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    const result = await adapter.publish(mockContext);

    expect(result.platformPostId).toBe("fb_vid_112233");
    expect(result.publishedUrl).toBe("https://www.facebook.com/109283746554/videos/fb_vid_112233/");
    expect(mockContext.recordDispatch).toHaveBeenCalledWith("FACEBOOK_VIDEO_UPLOAD_INIT");
    expect(mockContext.recordDispatch).toHaveBeenCalledWith("FACEBOOK_VIDEO_PUBLISH_FINISH");
    expect(mockContext.recordSession).toHaveBeenCalledWith("fb_vid_112233", expect.objectContaining({ finishSuccess: true }));
  });

  /* =====================================================================
   * 2. Multi-chunk Transfer
   * ===================================================================== */

  it("Scenario 2: Transfers video across multiple sequential chunks with server-returned offset progression", async () => {
    const chunkSizeBytes = 256 * 1024;
    const transferCalls: any[] = [];

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      // Start
      if (urlStr.includes("upload_phase=start") || (init?.body && init.body.toString().includes("upload_phase=start"))) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_session_multi",
            video_id: "fb_vid_multi",
            start_offset: "0",
            end_offset: String(chunkSizeBytes),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      // Transfer
      if (init?.body instanceof FormData) {
        const formData = init.body;
        const startOffset = formData.get("start_offset");
        transferCalls.push(startOffset);

        if (startOffset === "0") {
          return new Response(
            JSON.stringify({
              start_offset: String(chunkSizeBytes),
              end_offset: String(512 * 1024),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        } else {
          return new Response(
            JSON.stringify({
              start_offset: String(512 * 1024),
              end_offset: String(512 * 1024),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      }

      // Finish
      if (init?.body && init.body.toString().includes("upload_phase=finish")) {
        return new Response(JSON.stringify({ success: true, id: "fb_vid_multi" }), { status: 200 });
      }

      // Verification
      if (urlStr.includes("/fb_vid_multi")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_multi",
            published: true,
            status: { video_status: "ready" },
            permalink_url: "https://www.facebook.com/109283746554/videos/fb_vid_multi/",
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes,
      readFileChunkFn: async (_path, start, end) => sampleVideoBuffer.subarray(start, end),
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    const result = await adapter.publish(mockContext);

    expect(result.platformPostId).toBe("fb_vid_multi");
    expect(transferCalls).toEqual(["0", String(chunkSizeBytes)]);
  });

  /* =====================================================================
   * 3. Offset Recovery during Transfer
   * ===================================================================== */

  it("Scenario 3: Queries session status and recovers offset when chunk transfer encounters network error", async () => {
    let failedOnce = false;

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      // Start
      if (init?.body && init.body.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_session_recover",
            start_offset: "0",
            end_offset: "262144",
          }),
          { status: 200 }
        );
      }

      // Transfer with simulated transient failure
      if (init?.body instanceof FormData) {
        if (!failedOnce) {
          failedOnce = true;
          throw new Error("Network socket hangup during chunk POST");
        }
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      // Status query without chunk
      if (init?.body && init.body.toString().includes("upload_phase=transfer") && !(init.body instanceof FormData)) {
        return new Response(
          JSON.stringify({
            start_offset: "262144",
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      // Finish
      if (init?.body && init.body.toString().includes("upload_phase=finish")) {
        return new Response(JSON.stringify({ success: true, id: "fb_vid_recovered" }), { status: 200 });
      }

      // Verification
      if (urlStr.includes("/fb_vid_recovered")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_recovered",
            published: true,
            status: { video_status: "ready" },
            permalink_url: "https://www.facebook.com/109283746554/videos/fb_vid_recovered/",
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async (_path, start, end) => sampleVideoBuffer.subarray(start, end),
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    const result = await adapter.publish(mockContext);
    expect(result.platformPostId).toBe("fb_vid_recovered");
    expect(failedOnce).toBe(true);
  });

  /* =====================================================================
   * 4. Processing Pending & Retry Lifecycle
   * ===================================================================== */

  it("Scenario 4: When video status is 'processing', preserves videoId in session and throws PublishRetryableError", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      if (init?.body && init.body.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_session_proc",
            video_id: "fb_vid_proc_123",
            start_offset: "0",
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body instanceof FormData) {
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body && init.body.toString().includes("upload_phase=finish")) {
        return new Response(JSON.stringify({ success: true, id: "fb_vid_proc_123" }), { status: 200 });
      }

      if (urlStr.includes("/fb_vid_proc_123")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_proc_123",
            status: {
              video_status: "processing",
              uploading_phase: { status: "complete" },
              processing_phase: { status: "in_progress" },
            },
            published: true,
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => sampleVideoBuffer,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 30, // Timeout quickly in test
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(PublishRetryableError);
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "fb_vid_proc_123",
      expect.objectContaining({
        videoId: "fb_vid_proc_123",
        processingStatus: "processing",
      })
    );
  });

  /* =====================================================================
   * 5. Cross-Attempt Recovery (Attempt 2 with existing videoId)
   * ===================================================================== */

  it("Scenario 5: Attempt 2 skips upload entirely when existing videoId is stored in attempt session data", async () => {
    mockContext.attempt.attemptNumber = 2;
    mockContext.attempt.encryptedSessionData = encryptToken(
      JSON.stringify({
        uploadSessionId: "fb_session_proc",
        videoId: "fb_vid_existing_7788",
        processingStatus: "processing",
      })
    );

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = url.toString();

      if (urlStr.includes("/fb_vid_existing_7788")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_existing_7788",
            published: true,
            status: {
              video_status: "ready",
              processing_phase: { status: "complete" },
            },
            permalink_url: "https://www.facebook.com/109283746554/videos/fb_vid_existing_7788/",
          }),
          { status: 200 }
        );
      }

      throw new Error("Should not call any upload endpoints during verification recovery!");
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    const result = await adapter.publish(mockContext);

    expect(result.platformPostId).toBe("fb_vid_existing_7788");
    expect(result.publishedUrl).toBe("https://www.facebook.com/109283746554/videos/fb_vid_existing_7788/");
    expect(mockContext.recordDispatch).not.toHaveBeenCalled(); // No new dispatches recorded!
  });

  /* =====================================================================
   * 6. Cross-Attempt Recovery via Previous Attempt Lookup in Database
   * ===================================================================== */

  it("Scenario 6: Attempt 2 finds existing videoId from previous database attempt record", async () => {
    mockContext.attempt.attemptNumber = 2;
    mockContext.attempt.encryptedSessionData = null; // Current attempt starts empty

    (prisma.socialPublishAttempt.findFirst as any).mockResolvedValueOnce({
      id: "attempt_fb_0",
      attemptNumber: 1,
      platformExternalId: "fb_vid_from_db_4455",
      encryptedSessionData: encryptToken(
        JSON.stringify({
          uploadSessionId: "fb_sess_db",
          videoId: "fb_vid_from_db_4455",
        })
      ),
    });

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = url.toString();

      if (urlStr.includes("/fb_vid_from_db_4455")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_from_db_4455",
            published: true,
            status: { video_status: "ready" },
            permalink_url: "https://www.facebook.com/109283746554/videos/fb_vid_from_db_4455/",
          }),
          { status: 200 }
        );
      }

      throw new Error("Unexpected upload call during recovery");
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    const result = await adapter.publish(mockContext);
    expect(result.platformPostId).toBe("fb_vid_from_db_4455");
  });

  /* =====================================================================
   * 7. Pre-flight Ownership Validation
   * ===================================================================== */

  it("Scenario 7: Rejects execution if job initiator does not match account connector", async () => {
    mockContext.job.initiatedByAdminId = 999;
    mockContext.account.connectedByAdminId = 42;

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookPublishError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/does not own connected account/);
  });

  /* =====================================================================
   * 8. Account Platform Validation
   * ===================================================================== */

  it("Scenario 8: Rejects account if platform is not FACEBOOK", async () => {
    (mockContext.account as any).platform = "INSTAGRAM";

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookPublishError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/expected "FACEBOOK"/);
  });

  /* =====================================================================
   * 9. Account Status Validation
   * ===================================================================== */

  it("Scenario 9: Rejects account if status is not CONNECTED", async () => {
    mockContext.account.status = "DISCONNECTED";

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookPublishError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/is not CONNECTED/);
  });

  /* =====================================================================
   * 10. Missing Page ID (platformAccountId) Validation
   * ===================================================================== */

  it("Scenario 10: Rejects account if platformAccountId (Page ID) is missing or empty", async () => {
    mockContext.account.platformAccountId = "";

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookPublishError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/missing a valid platformAccountId/);
  });

  /* =====================================================================
   * 11. Missing Publishing Permission (pages_manage_posts)
   * ===================================================================== */

  it("Scenario 11: Throws FacebookPermissionError if account lacks pages_manage_posts scope even if CREATE_CONTENT is present", async () => {
    mockContext.account.scopes = "pages_show_list,pages_read_engagement"; // Missing pages_manage_posts
    mockContext.account.metadata = { tasks: ["CREATE_CONTENT"] };

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookPermissionError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/pages_manage_posts/);
  });

  /* =====================================================================
   * 12. Valid Permission (pages_manage_posts + CREATE_CONTENT)
   * ===================================================================== */

  it("Scenario 12: Accepts account when both pages_manage_posts scope and CREATE_CONTENT task are present", async () => {
    mockContext.account.scopes = "pages_show_list,pages_manage_posts";
    mockContext.account.metadata = { tasks: ["CREATE_CONTENT"] };

    const adapter = new FacebookPublishAdapter();
    await expect(adapter.validateAccount(mockContext.account)).resolves.toBeUndefined();
  });

  /* =====================================================================
   * 13a. MANAGE without CREATE_CONTENT is Rejected
   * ===================================================================== */

  it("Scenario 13a: Rejects account if metadata.tasks contains MANAGE without CREATE_CONTENT", async () => {
    mockContext.account.scopes = "pages_manage_posts";
    mockContext.account.metadata = { tasks: ["MANAGE"] }; // MANAGE alone must NOT satisfy publishing

    const adapter = new FacebookPublishAdapter();
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(FacebookPermissionError);
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(
      /lacks required Facebook Page task: CREATE_CONTENT/
    );
  });

  /* =====================================================================
   * 13b. MODERATE alone is Rejected
   * ===================================================================== */

  it("Scenario 13b: Rejects account if metadata.tasks contains only MODERATE", async () => {
    mockContext.account.scopes = "pages_manage_posts";
    mockContext.account.metadata = { tasks: ["MODERATE"] };

    const adapter = new FacebookPublishAdapter();
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(FacebookPermissionError);
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(
      /lacks required Facebook Page task: CREATE_CONTENT/
    );
  });

  /* =====================================================================
   * 13c. Missing Task Information Handled Safely
   * ===================================================================== */

  it("Scenario 13c: Rejects account safely when metadata or task information is completely missing", async () => {
    mockContext.account.scopes = "pages_manage_posts";
    mockContext.account.metadata = null as any;

    const adapter = new FacebookPublishAdapter();
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(FacebookPermissionError);
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(
      /missing verified Facebook Page task information/
    );

    // Empty tasks array also safely rejected
    mockContext.account.metadata = { tasks: [] };
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(FacebookPermissionError);
    await expect(adapter.validateAccount(mockContext.account)).rejects.toThrow(
      /missing verified Facebook Page tasks/
    );
  });

  /* =====================================================================
   * 14. Meta Token Error 190 (Expired/Revoked Token)
   * ===================================================================== */

  it("Scenario 14: Translates Meta error code 190 into non-retryable FacebookTokenError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "Error validating access token: Session has expired.",
            type: "OAuthException",
            code: 190,
            error_subcode: 463,
          },
        }),
        { status: 401 }
      );
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookTokenError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/Reauthorization is required/);
  });

  /* =====================================================================
   * 15. Meta Token Error Subcodes (458, 460, 467, 490)
   * ===================================================================== */

  it("Scenario 15: Translates revocation subcode 458 (app deauthorized) into FacebookTokenError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "The user has deauthorized the application.",
            type: "OAuthException",
            code: 102,
            error_subcode: 458,
          },
        }),
        { status: 401 }
      );
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookTokenError);
  });

  /* =====================================================================
   * 16. Meta Permission Errors (Code 200 / 10 / 283)
   * ===================================================================== */

  it("Scenario 16: Translates Meta error code 200 (permission error) into FacebookPermissionError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "(#200) The user hasn't authorized the application to perform this action.",
            type: "OAuthException",
            code: 200,
          },
        }),
        { status: 403 }
      );
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookPermissionError);
  });

  /* =====================================================================
   * 17. Meta Rate Limit Errors (Code 4 / 17 / 32 / 613)
   * ===================================================================== */

  it("Scenario 17: Translates Meta rate limit code 4 into retryable FacebookRateLimitError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "Application request limit reached.",
            type: "OAuthException",
            code: 4,
          },
        }),
        { status: 400 }
      );
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    try {
      await adapter.publish(mockContext);
      expect.fail("Should have thrown FacebookRateLimitError");
    } catch (err: any) {
      expect(err).toBeInstanceOf(FacebookRateLimitError);
      expect(err.isRetryable).toBe(true);
      expect(err.platformErrorCode).toBe(4);
    }
  });

  /* =====================================================================
   * 18. Transient Meta Server Error (Code 1 or 2, or HTTP 500)
   * ===================================================================== */

  it("Scenario 18: Treats Meta code 2 (temporary service error) as retryable FacebookPublishError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "An unexpected error has occurred. Please retry your request later.",
            type: "OAuthException",
            code: 2,
          },
        }),
        { status: 500 }
      );
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    try {
      await adapter.publish(mockContext);
      expect.fail("Should have thrown FacebookPublishError");
    } catch (err: any) {
      expect(err).toBeInstanceOf(FacebookPublishError);
      expect(err.isRetryable).toBe(true);
    }
  });

  /* =====================================================================
   * 19. Video Processing Failure on Meta (video_status: 'error')
   * ===================================================================== */

  it("Scenario 19: Throws non-retryable FacebookProcessingError when Meta reports video_status='error'", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      if (init?.body && init.body.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_sess_fail",
            video_id: "fb_vid_failed",
            start_offset: "0",
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body instanceof FormData) {
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body && init.body.toString().includes("upload_phase=finish")) {
        return new Response(JSON.stringify({ success: true, id: "fb_vid_failed" }), { status: 200 });
      }

      if (urlStr.includes("/fb_vid_failed")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_failed",
            status: {
              video_status: "error",
              processing_phase: {
                status: "error",
                errors: ["Corrupted video container or unsupported codec."],
              },
            },
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => sampleVideoBuffer,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookProcessingError);
  });

  /* =====================================================================
   * 20. Video Format Validation (Non-MP4 format rejected)
   * ===================================================================== */

  it("Scenario 20: Throws FacebookVideoValidationError if asset format is not mp4", async () => {
    (mockContext.asset as any).format = "avi";

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookVideoValidationError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/requires MP4 format/);
  });

  /* =====================================================================
   * 21. Video File Size Validation (0 bytes rejected)
   * ===================================================================== */

  it("Scenario 21: Throws FacebookVideoValidationError if video file size is 0 bytes", async () => {
    mockContext.asset.contentLengthBytes = 0;
    mockContext.asset.localFilePath = "";

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookVideoValidationError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/Invalid video file size/);
  });

  /* =====================================================================
   * 22. AbortSignal before Upload Initialization
   * ===================================================================== */

  it("Scenario 22: Halts immediately if AbortSignal is already triggered before start", async () => {
    abortController.abort();

    const fetchMock = vi.fn();
    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.publish(mockContext)).rejects.toThrow(WorkerExecutionError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  /* =====================================================================
   * 23. AbortSignal during Chunk Transfer
   * ===================================================================== */

  it("Scenario 23: Respects AbortSignal during chunk transfer loop", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.body && init.body.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_session_abort",
            start_offset: "0",
            end_offset: "262144",
          }),
          { status: 200 }
        );
      }

      // Abort during transfer
      abortController.abort();
      throw new Error("Transfer aborted");
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => sampleVideoBuffer,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow();
  });

  /* =====================================================================
   * 24. Lease Loss before Chunk Transfer
   * ===================================================================== */

  it("Scenario 24: Rejects upload immediately if lease loss abort signal is triggered", async () => {
    abortController.abort();

    const adapter = new FacebookPublishAdapter();

    await expect(adapter.publish(mockContext)).rejects.toThrow(WorkerExecutionError);
  });

  /* =====================================================================
   * 25. Ambiguous Outcome after Stage C Dispatch Marker
   * ===================================================================== */

  it("Scenario 25: Throws AmbiguousPublishError if crash occurred after finish dispatch marker and status is unresolved", async () => {
    mockContext.attempt.dispatchOperation = "FACEBOOK_VIDEO_PUBLISH_FINISH";
    mockContext.attempt.encryptedSessionData = encryptToken(
      JSON.stringify({ uploadSessionId: "fb_sess_crashed" })
    );

    const fetchMock = vi.fn(async () => {
      // Query fails to find video
      return new Response(JSON.stringify({ error: { message: "Session expired", code: 100 } }), { status: 400 });
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.publish(mockContext)).rejects.toThrow(AmbiguousPublishError);
  });

  /* =====================================================================
   * 26. Crash Recovery after Stage C Dispatch Marker with Video Ready
   * ===================================================================== */

  it("Scenario 26: Recovers successfully when resuming after finish dispatch marker if video is already ready", async () => {
    mockContext.attempt.dispatchOperation = "FACEBOOK_VIDEO_PUBLISH_FINISH";
    mockContext.attempt.encryptedSessionData = encryptToken(
      JSON.stringify({
        uploadSessionId: "fb_sess_finish_ok",
        videoId: "fb_vid_recovered_finish",
      })
    );

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = url.toString();

      if (urlStr.includes("/fb_vid_recovered_finish")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_recovered_finish",
            published: true,
            status: { video_status: "ready" },
            permalink_url: "https://www.facebook.com/109283746554/videos/fb_vid_recovered_finish/",
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    const result = await adapter.publish(mockContext);
    expect(result.platformPostId).toBe("fb_vid_recovered_finish");
    expect(result.publishedUrl).toBe("https://www.facebook.com/109283746554/videos/fb_vid_recovered_finish/");
  });

  /* =====================================================================
   * 27. Log Sanitization
   * ===================================================================== */

  it("Scenario 27: Redacts access tokens, upload session IDs, and AWS credentials in log and error messages", () => {
    const rawMessage =
      "Request to https://graph.facebook.com/v27.0/videos?access_token=EAAB12345SECRET&upload_session_id=123456789&X-Amz-Signature=abcd12345efgh";
    const sanitized = sanitizeLogMessage(rawMessage);

    expect(sanitized).not.toContain("EAAB12345SECRET");
    expect(sanitized).not.toContain("123456789");
    expect(sanitized).not.toContain("abcd12345efgh");
    expect(sanitized).toContain("access_token=[REDACTED]");
    expect(sanitized).toContain("upload_session_id=[REDACTED]");
    expect(sanitized).toContain("X-Amz-Signature=[REDACTED]");
  });

  /* =====================================================================
   * 28. Registry Integration & Deferred Platform Verification
   * ===================================================================== */

  it("Scenario 28: PublishingAdapterRegistry registers Instagram, YouTube, and Facebook; rejects X with deferred notice", () => {
    const registry = createDefaultAdapterRegistry();

    expect(registry.has("INSTAGRAM")).toBe(true);
    expect(registry.has("YOUTUBE")).toBe(true);
    expect(registry.has("FACEBOOK")).toBe(true);
    expect(registry.has("X")).toBe(false);

    expect(registry.get("FACEBOOK")).toBeInstanceOf(FacebookPublishAdapter);
    expect(registry.get("INSTAGRAM")).toBeDefined();
    expect(registry.get("YOUTUBE")).toBeDefined();

    expect(() => registry.get("X")).toThrow(
      /automatic publishing to X \(Twitter\) is currently deferred/i
    );

    expect(() =>
      registry.register({
        platform: "X",
        publish: vi.fn(),
        validateAccount: vi.fn(),
      } as any)
    ).toThrow(/Cannot register publishing adapter for X/);
  });

  /* =====================================================================
   * 29. Missing upload_session_id in Start Phase
   * ===================================================================== */

  it("Scenario 29: Throws FacebookPublishError if start response lacks upload_session_id", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    const adapter = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.publish(mockContext)).rejects.toThrow(FacebookPublishError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/missing upload_session_id/);
  });

  /* =====================================================================
   * 30. Supported Dedicated Video Permalink Lookup
   * ===================================================================== */

  it("Scenario 30: Performs supported dedicated permalink lookup when initial verification omits permalink_url", async () => {
    let dedicatedLookupCalled = false;

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      if (init?.body && init.body.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_sess_nopermalink",
            video_id: "fb_vid_lookup",
            start_offset: "0",
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body instanceof FormData) {
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body && init.body.toString().includes("upload_phase=finish")) {
        return new Response(JSON.stringify({ success: true, id: "fb_vid_lookup" }), { status: 200 });
      }

      // Initial status check: ready, but permalink_url omitted
      if (urlStr.includes("/fb_vid_lookup?fields=id,status,permalink_url,published")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_lookup",
            published: true,
            status: { video_status: "ready" },
          }),
          { status: 200 }
        );
      }

      // Dedicated permalink lookup: /{videoId}?fields=permalink_url
      if (urlStr.includes("/fb_vid_lookup?fields=permalink_url")) {
        dedicatedLookupCalled = true;
        return new Response(
          JSON.stringify({
            id: "fb_vid_lookup",
            permalink_url: "https://www.facebook.com/109283746554/videos/fb_vid_lookup/",
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => sampleVideoBuffer,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    const result = await adapter.publish(mockContext);
    expect(dedicatedLookupCalled).toBe(true);
    expect(result.platformPostId).toBe("fb_vid_lookup");
    expect(result.publishedUrl).toBe("https://www.facebook.com/109283746554/videos/fb_vid_lookup/");
  });

  /* =====================================================================
   * 31. Unavailable Permalink Verification (Preserves Video ID, Refuses to Fabricate URL, Throws PublishRetryableError)
   * ===================================================================== */

  it("Scenario 31: When reliable permalink cannot be retrieved from Meta, preserves video ID and throws PublishRetryableError without fabricating unverified URL", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      if (init?.body && init.body.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_sess_unavail",
            video_id: "fb_vid_unavail_999",
            start_offset: "0",
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body instanceof FormData) {
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body && init.body.toString().includes("upload_phase=finish")) {
        return new Response(JSON.stringify({ success: true, id: "fb_vid_unavail_999" }), { status: 200 });
      }

      // Initial status check: ready, but permalink_url omitted
      if (urlStr.includes("/fb_vid_unavail_999?fields=id,status,permalink_url,published")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_unavail_999",
            published: true,
            status: { video_status: "ready" },
          }),
          { status: 200 }
        );
      }

      // Dedicated permalink lookup returns empty/null
      if (urlStr.includes("/fb_vid_unavail_999?fields=permalink_url")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_unavail_999",
            permalink_url: null,
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => sampleVideoBuffer,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(PublishRetryableError);
    await expect(adapter.publish(mockContext)).rejects.toThrow(/permalink.*is not yet available/i);

    // Verifies that video ID was preserved in attempt session data with permalinkPending: true
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "fb_vid_unavail_999",
      expect.objectContaining({
        videoId: "fb_vid_unavail_999",
        processingStatus: "ready",
        permalinkPending: true,
      })
    );
  });

  /* =====================================================================
   * 32. Robust Facebook Permalink URL Validation Unit Tests
   * ===================================================================== */

  it("Scenario 32: Validates trusted Facebook permalink URLs and rejects spoofed or invalid URLs", () => {
    // Valid trusted URLs
    expect(isValidFacebookPermalinkUrl("https://www.facebook.com/109283746554/videos/12345/")).toBe(true);
    expect(isValidFacebookPermalinkUrl("https://facebook.com/watch/?v=12345")).toBe(true);
    expect(isValidFacebookPermalinkUrl("https://web.facebook.com/page/videos/999/")).toBe(true);
    expect(isValidFacebookPermalinkUrl("https://m.facebook.com/watch/?v=999")).toBe(true);
    expect(isValidFacebookPermalinkUrl("https://fb.watch/abcd1234/")).toBe(true);

    // Insecure HTTP protocol -> rejected
    expect(isValidFacebookPermalinkUrl("http://www.facebook.com/videos/12345")).toBe(false);

    // Spoofed domain (attacker controls subdomain or suffix) -> rejected
    expect(isValidFacebookPermalinkUrl("https://facebook.com.attacker.example/videos/123")).toBe(false);
    expect(isValidFacebookPermalinkUrl("https://attacker.example/facebook.com/videos/123")).toBe(false);
    expect(isValidFacebookPermalinkUrl("https://notfacebook.com/videos/123")).toBe(false);

    // Credentials embedded in URL -> rejected
    expect(isValidFacebookPermalinkUrl("https://user:pass@www.facebook.com/videos/123")).toBe(false);
    expect(isValidFacebookPermalinkUrl("https://facebook.com@attacker.com/videos/123")).toBe(false);

    // Unexpected custom port -> rejected
    expect(isValidFacebookPermalinkUrl("https://www.facebook.com:8080/videos/123")).toBe(false);
    expect(isValidFacebookPermalinkUrl("https://www.facebook.com:3000/videos/123")).toBe(false);

    // Invalid scheme / payload -> rejected
    expect(isValidFacebookPermalinkUrl("javascript:alert(1)")).toBe(false);
    expect(isValidFacebookPermalinkUrl("data:text/html,malicious")).toBe(false);
    expect(isValidFacebookPermalinkUrl("")).toBe(false);
    expect(isValidFacebookPermalinkUrl(null as any)).toBe(false);

    // Relative Graph API permalink_url normalization
    expect(normalizeFacebookPermalinkUrl("/1456177527577906/videos/1023225040275085/")).toBe(
      "https://www.facebook.com/1456177527577906/videos/1023225040275085/"
    );
    expect(normalizeFacebookPermalinkUrl("https://www.facebook.com/1456177527577906/videos/1023225040275085/")).toBe(
      "https://www.facebook.com/1456177527577906/videos/1023225040275085/"
    );
    expect(normalizeFacebookPermalinkUrl("//attacker.com/videos/123")).toBeNull();
    expect(normalizeFacebookPermalinkUrl("https://facebook.com.attacker.example/videos/123")).toBeNull();
  });

  /* =====================================================================
   * 33. Rejection of Spoofed Permalink from Meta Graph API Payload
   * ===================================================================== */

  it("Scenario 33: Rejects spoofed permalink returned in API response, preserves videoId, and throws PublishRetryableError", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      if (init?.body && init.body.toString().includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_sess_spoof",
            video_id: "fb_vid_spoof_555",
            start_offset: "0",
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body instanceof FormData) {
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body && init.body.toString().includes("upload_phase=finish")) {
        return new Response(JSON.stringify({ success: true, id: "fb_vid_spoof_555" }), { status: 200 });
      }

      // Initial check returns spoofed domain
      if (urlStr.includes("/fb_vid_spoof_555?fields=id,status,permalink_url,published")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_spoof_555",
            published: true,
            status: { video_status: "ready" },
            permalink_url: "https://facebook.com.attacker.example/videos/555", // Spoofed!
          }),
          { status: 200 }
        );
      }

      // Dedicated lookup also returns spoofed or invalid domain
      if (urlStr.includes("/fb_vid_spoof_555?fields=permalink_url")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_spoof_555",
            permalink_url: "http://insecure-http.com/555",
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => sampleVideoBuffer,
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(PublishRetryableError);
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "fb_vid_spoof_555",
      expect.objectContaining({
        videoId: "fb_vid_spoof_555",
        processingStatus: "ready",
        permalinkPending: true,
      })
    );
  });

  /* =====================================================================
   * 34. Extracts Description from extraOptions.description When Caption is Empty
   * ===================================================================== */

  it("Scenario 34: Sends description from contentSnapshot.extraOptions.description when top-level caption is empty", async () => {
    const expectedDescription =
      "🏡 Understanding How AI Will Transform Real Estate\n\nExplore verified properties on REBX: https://rebx.app\n\n#REBX";

    mockContext.job.contentSnapshot = {
      title: "How AI Will Transform Real Estate",
      caption: "",
      extraOptions: {
        description: expectedDescription,
      },
    };

    let capturedFinishBody = "";

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();
      const bodyStr = init?.body ? init.body.toString() : "";

      if (bodyStr.includes("upload_phase=start")) {
        return new Response(
          JSON.stringify({
            upload_session_id: "fb_sess_desc_1",
            video_id: "fb_vid_desc_1",
            start_offset: "0",
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (init?.body instanceof FormData) {
        return new Response(
          JSON.stringify({
            start_offset: String(512 * 1024),
            end_offset: String(512 * 1024),
          }),
          { status: 200 }
        );
      }

      if (bodyStr.includes("upload_phase=finish")) {
        capturedFinishBody = bodyStr;
        return new Response(
          JSON.stringify({ success: true, id: "fb_vid_desc_1" }),
          { status: 200 }
        );
      }

      if (urlStr.includes("/fb_vid_desc_1?fields=id,status,permalink_url,published")) {
        return new Response(
          JSON.stringify({
            id: "fb_vid_desc_1",
            status: { video_status: "ready" },
            published: true,
            permalink_url: "/109283746554/videos/fb_vid_desc_1/",
          }),
          { status: 200 }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const adapter = new FacebookPublishAdapter({
      fetchFn: fetchMock as any,
      readFileChunkFn: async () => Buffer.alloc(512 * 1024),
      processingPollIntervalMs: 10,
      maxProcessingWaitMs: 100,
    });

    const result = await adapter.publish(mockContext);
    expect(result.publishedUrl).toBe("https://www.facebook.com/109283746554/videos/fb_vid_desc_1/");

    const finishParams = new URLSearchParams(capturedFinishBody);
    expect(finishParams.get("title")).toBe("How AI Will Transform Real Estate");
    expect(finishParams.get("description")).toBe(expectedDescription);
  });
});
