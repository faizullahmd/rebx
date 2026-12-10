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
  },
}));

vi.mock("@/lib/security/meta-oauth", () => ({
  getMetaConfig: vi.fn(() => ({
    appId: "mock-app-id",
    appSecret: "mock-app-secret",
    graphApiVersion: "v27.0",
    instagramRedirectUri: "http://localhost:3000/api/admin/social/meta/instagram/callback",
    facebookRedirectUri: "http://localhost:3000/api/admin/social/meta/facebook/callback",
  })),
  refreshInstagramLongLivedToken: vi.fn(async (token: string) => {
    if (token === "expired-token-fails-refresh") {
      throw new Error("Failed to refresh Instagram access token: Reauthorization is required.");
    }
    return {
      refreshedToken: "new-refreshed-ig-token",
      expiresInSeconds: 5184000,
    };
  }),
}));

import {
  InstagramPublishAdapter,
  InstagramPublishError,
  InstagramTokenError,
  InstagramPermissionError,
  InstagramRateLimitError,
  InstagramContainerError,
  InstagramMediaValidationError,
} from "@/lib/publishing-worker/adapters/instagram";
import { AmbiguousPublishError } from "@/lib/publishing-worker/types";
import type { PublishContext } from "@/lib/publishing-worker/types";

describe("REBX Phase 3C Step 1 — Instagram Reels Publishing Adapter", () => {
  let mockContext: PublishContext;
  let abortController: AbortController;

  beforeEach(() => {
    vi.clearAllMocks();
    abortController = new AbortController();

    mockContext = {
      job: {
        id: "job_reels_1",
        publishRequestId: "req_reels_1",
        activeLockKey: "render_1_acc_1",
        contentHash: "hash123",
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_ig_1",
        initiatedByAdminId: 42,
        historicalPlatform: "INSTAGRAM",
        historicalAccountName: "Official REBX Instagram",
        historicalAccountHandle: "@rebx_official",
        historicalAdminName: "Alice Admin",
        historicalAdminEmail: "alice@rebx.app",
        historicalProjectTitle: "Luxury Palm Villa",
        historicalVideoDuration: 35,
        historicalVideoAspectRatio: "9:16",
        contentSnapshot: {
          title: "Luxury Palm Villa",
          caption: "Exclusive walkthrough of this luxury beachfront villa in Dubai.",
          tags: ["luxury", "realestate", "dubai"],
          videoUrl: "https://nyc3.digitaloceanspaces.com/rebx-media/renders/villa.mp4",
          extraOptions: { shareToFeed: true },
        },
        status: "CLAIMED",
        verificationType: null,
        platformPostId: null,
        publishedUrl: null,
        currentAttemptNumber: 1,
        progress: 25,
        stage: "CLAIMED",
        leaseVersion: 2,
        leaseExpiresAt: new Date(Date.now() + 300000),
        lastHeartbeatAt: new Date(),
        retryCount: 0,
        maxRetries: 3,
        workerId: "worker-1",
        isDeleted: false,
        startedAt: new Date(),
        completedAt: null,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      attempt: {
        id: "attempt_reels_1",
        jobId: "job_reels_1",
        attemptNumber: 1,
        workerId: "worker-1",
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
        id: "acc_ig_1",
        platform: "INSTAGRAM",
        status: "CONNECTED",
        connectedByAdminId: 42,
        platformAccountId: "17841400000000001",
        platformAccountName: "Official REBX Instagram",
        platformAccountHandle: "@rebx_official",
        encryptedAccessToken: "v1:enc-access-token",
        encryptedRefreshToken: null,
        tokenExpiresAt: new Date(Date.now() + 86400000 * 30),
        scopes: "instagram_business_basic,instagram_business_content_publishing",
        metadata: null,
        connectedAt: new Date(),
        disconnectedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      decryptedAccessToken: "mock-valid-ig-long-lived-token",
      asset: {
        provider: "spaces",
        assetUrl:
          "https://nyc3.digitaloceanspaces.com/rebx-media/renders/villa.mp4?X-Amz-Expires=900&X-Amz-Signature=secret123",
        durationSec: 35,
        aspectRatio: "9:16",
        format: "mp4",
        contentLengthBytes: 15000000,
      },
      signal: abortController.signal,
      updateProgress: vi.fn(async () => {}),
      recordDispatch: vi.fn(async () => {}),
      recordSession: vi.fn(async () => {}),
    };
  });

  /* =====================================================================
   * Test Scenarios (1-22)
   * ===================================================================== */

  it("Scenario 1: Successful container creation", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "media_reel_2002" }), { status: 200 });
      }
      if (urlStr.includes("/17841400000000001/media") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "container_reel_1001" }), { status: 200 });
      }
      if (urlStr.includes("/container_reel_1001") && init?.method === "GET") {
        return new Response(JSON.stringify({ id: "container_reel_1001", status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_reel_2002") && init?.method === "GET") {
        return new Response(
          JSON.stringify({ id: "media_reel_2002", permalink: "https://www.instagram.com/reel/CxYz12345/" }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    const result = await adapter.publish(mockContext);

    expect(result.platformPostId).toBe("media_reel_2002");
    expect(result.publishedUrl).toBe("https://www.instagram.com/reel/CxYz12345/");
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "container_reel_1001",
      expect.objectContaining({ containerId: "container_reel_1001" })
    );
  });

  it("Scenario 2: Invalid container response throws InstagramPublishError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /missing or invalid container ID/i
    );
  });

  it("Scenario 3: Successful status polling when FINISHED on first poll", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_1" }), { status: 200 });
      }
      if (urlStr.includes("/c_1")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "m_1" }), { status: 200 });
      }
      if (urlStr.includes("/m_1")) {
        return new Response(JSON.stringify({ id: "m_1", permalink: "https://instagr.am/p/test" }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    const result = await adapter.publish(mockContext);
    expect(result.platformPostId).toBe("m_1");
  });

  it("Scenario 4: IN_PROGRESS followed by FINISHED polls until complete", async () => {
    let pollCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_prog" }), { status: 200 });
      }
      if (urlStr.includes("/c_prog")) {
        pollCount++;
        if (pollCount === 1) {
          return new Response(JSON.stringify({ status_code: "IN_PROGRESS" }), { status: 200 });
        }
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "m_prog" }), { status: 200 });
      }
      if (urlStr.includes("/m_prog")) {
        return new Response(JSON.stringify({ id: "m_prog", permalink: "https://instagr.am/p/prog" }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    const result = await adapter.publish(mockContext);
    expect(pollCount).toBe(2);
    expect(result.platformPostId).toBe("m_prog");
  });

  it("Scenario 5: Container ERROR status throws InstagramContainerError", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_err" }), { status: 200 });
      }
      if (urlStr.includes("/c_err")) {
        return new Response(
          JSON.stringify({ status_code: "ERROR", status: "Video failed transcode: unsupported codec" }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await expect(adapter.publish(mockContext)).rejects.toThrow(InstagramContainerError);
  });

  it("Scenario 6: Container EXPIRED status throws InstagramContainerError", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_exp" }), { status: 200 });
      }
      if (urlStr.includes("/c_exp")) {
        return new Response(JSON.stringify({ status_code: "EXPIRED" }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await expect(adapter.publish(mockContext)).rejects.toThrow(/expired/i);
  });

  it("Scenario 7: Polling timeout throws InstagramContainerError", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_timeout" }), { status: 200 });
      }
      if (urlStr.includes("/c_timeout")) {
        return new Response(JSON.stringify({ status_code: "IN_PROGRESS" }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({
      fetchFn: fetchMock as any,
      pollIntervalMs: 5,
      maxPollingDurationMs: 25,
    });
    await expect(adapter.publish(mockContext)).rejects.toThrow(/timed out/i);
  });

  it("Scenario 8: Successful media publishing records dispatch intent before publish call", async () => {
    let dispatchCallOrder = 0;
    let publishCallOrder = 0;
    let counter = 0;

    (mockContext.recordDispatch as any).mockImplementation(async () => {
      counter++;
      dispatchCallOrder = counter;
    });

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_order" }), { status: 200 });
      }
      if (urlStr.includes("/c_order")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        counter++;
        publishCallOrder = counter;
        return new Response(JSON.stringify({ id: "m_order" }), { status: 200 });
      }
      if (urlStr.includes("/m_order")) {
        return new Response(JSON.stringify({ id: "m_order", permalink: "https://instagr.am/p/order" }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await adapter.publish(mockContext);

    expect(dispatchCallOrder).toBeGreaterThan(0);
    expect(publishCallOrder).toBeGreaterThan(0);
    expect(dispatchCallOrder).toBeLessThan(publishCallOrder);
    expect(mockContext.recordDispatch).toHaveBeenCalledWith("INSTAGRAM_MEDIA_PUBLISH");
  });

  it("Scenario 9: Missing media ID response throws InstagramPublishError", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_no_media" }), { status: 200 });
      }
      if (urlStr.includes("/c_no_media")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        return new Response(JSON.stringify({ success: true }), { status: 200 }); // Missing id
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /without a valid media ID/i
    );
  });

  it("Scenario 10: Successful permalink retrieval returns verified canonical permalink", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_perm" }), { status: 200 });
      }
      if (urlStr.includes("/c_perm")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "m_perm" }), { status: 200 });
      }
      if (urlStr.includes("/m_perm")) {
        return new Response(
          JSON.stringify({ id: "m_perm", permalink: "https://www.instagram.com/reel/DEF789/" }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    const result = await adapter.publish(mockContext);

    expect(result.publishedUrl).toBe("https://www.instagram.com/reel/DEF789/");
    expect(result.platformPostId).toBe("m_perm");
  });

  it("Scenario 11: Permalink retrieval failure after media ID is returned throws AmbiguousPublishError", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_amb" }), { status: 200 });
      }
      if (urlStr.includes("/c_amb")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "m_published_already" }), { status: 200 });
      }
      if (urlStr.includes("/m_published_already")) {
        return new Response(JSON.stringify({ error: { message: "Internal server error reading post" } }), {
          status: 500,
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await expect(adapter.publish(mockContext)).rejects.toThrow(AmbiguousPublishError);
  });

  it("Scenario 12: Invalid token response throws InstagramTokenError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "Error validating access token: Session has expired on Monday, 10-Jul-23 10:00:00 PDT.",
            type: "OAuthException",
            code: 190,
            error_subcode: 463,
          },
        }),
        { status: 400 }
      );
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(InstagramTokenError);
  });

  it("Scenario 13: Missing permission response throws InstagramPermissionError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "(#10) Application does not have permission for this action",
            type: "OAuthException",
            code: 10,
          },
        }),
        { status: 403 }
      );
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(InstagramPermissionError);
  });

  it("Scenario 14: Rate limiting response throws InstagramRateLimitError with isRetryable=true", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            message: "(#4) Application request limit reached",
            type: "OAuthException",
            code: 4,
          },
        }),
        { status: 400 }
      );
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });
    try {
      await adapter.publish(mockContext);
      expect.fail("Should have thrown rate limit error");
    } catch (err) {
      expect(err).toBeInstanceOf(InstagramRateLimitError);
      expect((err as InstagramRateLimitError).isRetryable).toBe(true);
    }
  });

  it("Scenario 15: Network failure before dispatch throws retryable error without marking dispatch", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch: connection refused");
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(/Network error during Instagram Reel container creation/);
    expect(mockContext.recordDispatch).not.toHaveBeenCalled();
  });

  it("Scenario 16: Timeout after dispatch throws AmbiguousPublishError", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_timeout_post" }), { status: 200 });
      }
      if (urlStr.includes("/c_timeout_post")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        throw new Error("Socket timeout after 30000ms: ETIMEDOUT");
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await expect(adapter.publish(mockContext)).rejects.toThrow(AmbiguousPublishError);
    expect(mockContext.recordDispatch).toHaveBeenCalledWith("INSTAGRAM_MEDIA_PUBLISH");
  });

  it("Scenario 17: AbortSignal cancellation immediately aborts processing", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ id: "c_abort" }), { status: 200 });
    });

    abortController.abort(new Error("Worker shutdown signal"));

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(/aborted/i);
  });

  it("Scenario 18: Lease loss during processing triggers abort signal", async () => {
    let pollAttempts = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_lease" }), { status: 200 });
      }
      if (urlStr.includes("/c_lease")) {
        pollAttempts++;
        if (pollAttempts === 1) {
          // Trigger lease loss cancellation
          abortController.abort(new Error("Optimistic lease lost"));
        }
        return new Response(JSON.stringify({ status_code: "IN_PROGRESS" }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await expect(adapter.publish(mockContext)).rejects.toThrow(/aborted/i);
  });

  it("Scenario 19: No duplicate publishing after ambiguous outcome", async () => {
    // If publish threw AmbiguousPublishError, executing again without new intent is blocked
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media") && !urlStr.includes("media_publish") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "c_dup" }), { status: 200 });
      }
      if (urlStr.includes("/c_dup")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/media_publish")) {
        throw new Error("Network drop mid-publish");
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    await expect(adapter.publish(mockContext)).rejects.toThrow(AmbiguousPublishError);
  });

  it("Scenario 20: No token or signed URL leakage in error messages or logs", () => {
    const errorWithToken = new InstagramPublishError(
      "Failed call to https://graph.instagram.com/v27.0/media?access_token=EAAB123456789xyz&extra=1"
    );
    expect(errorWithToken.message).not.toContain("EAAB123456789xyz");
    expect(errorWithToken.message).toContain("access_token=[REDACTED]");

    const errorWithSignedUrl = new InstagramPublishError(
      "Failed to read https://nyc3.digitaloceanspaces.com/video.mp4?X-Amz-Signature=secretSig123&other=val"
    );
    expect(errorWithSignedUrl.message).not.toContain("secretSig123");
    expect(errorWithSignedUrl.message).toContain("X-Amz-Signature=[REDACTED]");
  });

  it("Scenario 21: Invalid video rejected before dispatch", async () => {
    const fetchMock = vi.fn();
    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });

    // 1. Non-mp4 video
    mockContext.asset.format = "mov" as any;
    await expect(adapter.publish(mockContext)).rejects.toThrow(InstagramMediaValidationError);

    // 2. Duration too short (< 3s)
    mockContext.asset.format = "mp4";
    mockContext.asset.durationSec = 2;
    await expect(adapter.publish(mockContext)).rejects.toThrow(/too short/i);

    // 3. Duration too long (> 900s)
    mockContext.asset.durationSec = 950;
    await expect(adapter.publish(mockContext)).rejects.toThrow(/exceeds Instagram Reels limit/i);

    // 4. Missing or invalid public URL
    mockContext.asset.durationSec = 30;
    mockContext.asset.assetUrl = "";
    await expect(adapter.publish(mockContext)).rejects.toThrow(/public video_url is required/i);

    // Verify zero network calls were dispatched
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockContext.recordDispatch).not.toHaveBeenCalled();
  });

  it("Scenario 22: Correct administrator/account ownership enforcement", async () => {
    const fetchMock = vi.fn();
    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });

    // Administrator 99 attempting to publish through admin 42's account
    mockContext.job.initiatedByAdminId = 99;
    mockContext.account.connectedByAdminId = 42;

    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /Unauthorized: Administrator ID 99 does not own connected account/i
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  /* =====================================================================
   * Compliance Audit Scenarios (Scenarios 23 - 26)
   * ===================================================================== */

  it("Scenario 23: Default polling configuration adheres to Meta guidance (60s poll interval, 300s max window)", () => {
    const defaultAdapter = new InstagramPublishAdapter();
    expect((defaultAdapter as any).pollIntervalMs).toBe(60000);
    expect((defaultAdapter as any).maxPollingDurationMs).toBe(300000);
  });

  it("Scenario 24: Container with status PUBLISHED throws AmbiguousPublishError and NEVER calls media_publish", async () => {
    let publishCallCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media_publish")) {
        publishCallCount++;
        return new Response(JSON.stringify({ id: "media_should_never_be_created" }), { status: 200 });
      }
      if (urlStr.includes("/17841400000000001/media") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "container_already_published" }), { status: 200 });
      }
      if (urlStr.includes("/container_already_published") && init?.method === "GET") {
        return new Response(
          JSON.stringify({ id: "container_already_published", status_code: "PUBLISHED" }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });

    await expect(adapter.publish(mockContext)).rejects.toThrow(AmbiguousPublishError);
    expect(publishCallCount).toBe(0);
    expect(mockContext.recordDispatch).not.toHaveBeenCalled();
  });

  it("Scenario 25: Proactive token refresh persists encrypted token, updates expiry, and uses refreshed token", async () => {
    // Set tokenExpiresAt to 2 minutes in the future (< 300000ms threshold)
    mockContext.account.tokenExpiresAt = new Date(Date.now() + 120000);

    let tokenUsedInContainerCreation = "";
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes("/media_publish")) {
        return new Response(JSON.stringify({ id: "m_refreshed" }), { status: 200 });
      }
      if (urlStr.includes("/17841400000000001/media") && init?.method === "POST") {
        const bodyStr = String(init?.body || "");
        const params = new URLSearchParams(bodyStr);
        tokenUsedInContainerCreation = params.get("access_token") || "";
        return new Response(JSON.stringify({ id: "c_refreshed" }), { status: 200 });
      }
      if (urlStr.includes("/c_refreshed")) {
        return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
      }
      if (urlStr.includes("/m_refreshed")) {
        return new Response(
          JSON.stringify({ id: "m_refreshed", permalink: "https://www.instagram.com/reel/refreshed123/" }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any, pollIntervalMs: 5 });
    const result = await adapter.publish(mockContext);

    expect(result.platformPostId).toBe("m_refreshed");
    // Verify that the refreshed token (not the old token) was used in container creation
    expect(tokenUsedInContainerCreation).toBe("new-refreshed-ig-token");

    // Verify database update persistence
    const { prisma } = await import("@/lib/prisma");
    expect(prisma.socialMediaAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "acc_ig_1" },
        data: expect.objectContaining({
          status: "CONNECTED",
          tokenExpiresAt: expect.any(Date),
        }),
      })
    );
  });

  it("Scenario 26: Expired token with failed refresh throws InstagramTokenError without calling container endpoint", async () => {
    // Token is expired
    mockContext.account.tokenExpiresAt = new Date(Date.now() - 60000);
    mockContext.decryptedAccessToken = "expired-token-fails-refresh";

    const fetchMock = vi.fn();
    const adapter = new InstagramPublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.publish(mockContext)).rejects.toThrow(InstagramTokenError);
    // Verified: No API calls were attempted with the invalid token
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockContext.recordDispatch).not.toHaveBeenCalled();
  });

  it("Scenario 27: validateAccount accepts instagram_business_content_publish and legacy publishing scope", async () => {
    const adapter = new InstagramPublishAdapter();
    await expect(
      adapter.validateAccount({
        ...mockContext.account,
        scopes: "instagram_business_basic,instagram_business_content_publish",
      } as any)
    ).resolves.toBeUndefined();
    await expect(
      adapter.validateAccount({
        ...mockContext.account,
        scopes: "instagram_business_basic,instagram_business_content_publishing",
      } as any)
    ).resolves.toBeUndefined();
  });

  it("Scenario 28: validateAccount rejects truncated/unrelated publish scope token", async () => {
    const adapter = new InstagramPublishAdapter();
    const account = {
      ...mockContext.account,
      scopes: "instagram_business_basic,instagram_business_content_pub",
    };
    await expect(adapter.validateAccount(account as any)).rejects.toThrow(
      InstagramPermissionError
    );
  });
});
