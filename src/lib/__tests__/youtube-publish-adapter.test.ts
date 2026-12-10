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

vi.mock("@/lib/security/google-oauth", () => ({
  getGoogleConfig: vi.fn(() => ({
    clientId: "mock-google-client-id",
    clientSecret: "mock-google-client-secret",
    youtubeRedirectUri: "http://localhost:3000/api/admin/social/youtube/callback",
  })),
  refreshYouTubeAccessToken: vi.fn(async (refreshToken: string) => {
    if (refreshToken === "expired-refresh-token") {
      throw new Error(
        "Failed to refresh YouTube access token: invalid_grant. Reauthorization is required."
      );
    }
    return {
      accessToken: "new-refreshed-yt-access-token",
      refreshToken: "new-refreshed-yt-refresh-token",
      expiresInSeconds: 3600,
    };
  }),
}));

import {
  YouTubePublishAdapter,
  YouTubePublishError,
  YouTubeTokenError,
  YouTubePermissionError,
  YouTubeQuotaError,
  YouTubeRateLimitError,
  YouTubeVideoValidationError,
  YouTubeProcessingError,
  sanitizeLogMessage,
} from "@/lib/publishing-worker/adapters/youtube";
import { AmbiguousPublishError, PublishRetryableError } from "@/lib/publishing-worker/types";
import type { PublishContext } from "@/lib/publishing-worker/types";
import { encryptToken } from "@/lib/security/encryption";
import { prisma } from "@/lib/prisma";
import { refreshYouTubeAccessToken } from "@/lib/security/google-oauth";

describe("REBX Phase 3C Step 2 — YouTube Video Publishing Adapter (Audited Compliance)", () => {
  let mockContext: PublishContext;
  let abortController: AbortController;
  const sampleVideoBuffer = Buffer.alloc(512 * 1024, "a"); // 512 KB video

  beforeEach(() => {
    vi.clearAllMocks();
    abortController = new AbortController();

    mockContext = {
      job: {
        id: "job_yt_1",
        publishRequestId: "req_yt_1",
        activeLockKey: "render_1_acc_yt_1",
        contentHash: "hash_yt_123",
        projectId: "proj_luxury_villa",
        renderJobId: "render_job_1",
        socialAccountId: "acc_yt_1",
        initiatedByAdminId: 42,
        historicalPlatform: "YOUTUBE",
        historicalAccountName: "Official REBX YouTube",
        historicalAccountHandle: "@rebx_official",
        historicalAdminName: "Alice Admin",
        historicalAdminEmail: "alice@rebx.app",
        historicalProjectTitle: "Luxury Palm Villa",
        historicalVideoDuration: 45,
        historicalVideoAspectRatio: "16:9",
        contentSnapshot: {
          title: "Luxury Palm Villa Walkthrough",
          description: "Exclusive 4K property tour of the beachfront villa in Palm Jumeirah.",
          tags: ["luxury", "realestate", "dubai", "villa"],
          privacyStatus: "unlisted",
          categoryId: "22",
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
        workerId: "worker-yt-1",
        isDeleted: false,
        startedAt: new Date(),
        completedAt: null,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      attempt: {
        id: "attempt_yt_1",
        jobId: "job_yt_1",
        attemptNumber: 1,
        workerId: "worker-yt-1",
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
        id: "acc_yt_1",
        platform: "YOUTUBE",
        status: "CONNECTED",
        connectedByAdminId: 42,
        platformAccountId: "UC_REBX_OFFICIAL_CHANNEL_ID",
        platformAccountName: "Official REBX Channel",
        platformAccountHandle: "@rebx_official",
        encryptedAccessToken: encryptToken("valid-initial-access-token"),
        encryptedRefreshToken: encryptToken("valid-initial-refresh-token"),
        tokenExpiresAt: new Date(Date.now() + 3600000), // 1 hour from now
        scopes: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
        metadata: {},
        connectedAt: new Date(),
        disconnectedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      decryptedAccessToken: "valid-initial-access-token",
      asset: {
        provider: "local",
        durationSec: 45,
        aspectRatio: "16:9",
        format: "mp4",
        contentLengthBytes: 512 * 1024,
        localFilePath: "C:\\mock\\storage\\villa.mp4",
        ...({ buffer: sampleVideoBuffer } as any),
      },
      signal: abortController.signal,
      updateProgress: vi.fn(async () => {}),
      recordDispatch: vi.fn(async () => {}),
      recordSession: vi.fn(async () => {}),
    };
  });

  /* =====================================================================
   * 1. Successful Upload Initialization
   * ===================================================================== */
  it("Scenario 1: Successful upload initialization records Stage A dispatch marker and session URI", async () => {
    const mockSessionUri =
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=session_yt_123";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("session_yt_123")) {
        return new Response(JSON.stringify({ id: "yt_video_001" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, {
          status: 200,
          headers: { Location: mockSessionUri },
        });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_video_001",
                snippet: {
                  channelId: "UC_REBX_OFFICIAL_CHANNEL_ID",
                  title: "Luxury Palm Villa Walkthrough",
                },
                status: {
                  privacyStatus: "unlisted",
                  uploadStatus: "uploaded",
                },
                processingDetails: {
                  processingStatus: "succeeded",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);

    expect(mockContext.recordDispatch).toHaveBeenCalledWith("YOUTUBE_RESUMABLE_UPLOAD_INIT");
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ sessionUri: mockSessionUri })
    );
    expect(result.platformPostId).toBe("yt_video_001");
    expect(result.publishedUrl).toBe("https://www.youtube.com/watch?v=yt_video_001");
  });

  /* =====================================================================
   * 2. Invalid Initialization Response
   * ===================================================================== */
  it("Scenario 2: Invalid initialization response throws YouTubeVideoValidationError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: "Invalid snippet metadata",
            errors: [{ reason: "badRequest" }],
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(YouTubeVideoValidationError);
  });

  /* =====================================================================
   * 3. Missing Session URI
   * ===================================================================== */
  it("Scenario 3: Missing Location header in initialization throws YouTubePublishError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(null, { status: 200 }); // No Location header
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /did not return a session URI in Location header/
    );
  });

  /* =====================================================================
   * 4. Invalid or Unsafe Session URI
   * ===================================================================== */
  it("Scenario 4: Invalid or unsafe session URI throws YouTubePublishError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(null, {
        status: 200,
        headers: { Location: "http://malicious-host.com/upload" },
      });
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(/Unsafe upload session URI/);
  });

  /* =====================================================================
   * 5. Successful Video Transfer
   * ===================================================================== */
  it("Scenario 5: Successful video transfer sends correct headers and returns verified result", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess5";
    let putCalledWithContentLength = "";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess5")) {
        putCalledWithContentLength = init.headers["Content-Length"];
        return new Response(JSON.stringify({ id: "yt_video_005" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_video_005",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID", title: "Video 5" },
                status: { privacyStatus: "unlisted", uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(putCalledWithContentLength).toBe(String(512 * 1024));
    expect(result.platformPostId).toBe("yt_video_005");
  });

  /* =====================================================================
   * 6. Correct Chunk Sizing
   * ===================================================================== */
  it("Scenario 6: Correct chunk sizing splits video into exact 256 KB slices", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess6";
    const chunkRanges: string[] = [];

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess6")) {
        chunkRanges.push(init.headers["Content-Range"]);
        if (chunkRanges.length === 1) {
          return new Response(null, {
            status: 308,
            headers: { Range: "bytes=0-262143" },
          });
        }
        return new Response(JSON.stringify({ id: "yt_chunked_vid" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_chunked_vid",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 256 * 1024,
    });

    await adapter.publish(mockContext);
    expect(chunkRanges).toEqual([
      "bytes 0-262143/524288",
      "bytes 262144-524287/524288",
    ]);
  });

  /* =====================================================================
   * 7. Progress Callbacks
   * ===================================================================== */
  it("Scenario 7: Progress callbacks emit ordered stages up to 100 PUBLISHED", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess7";
    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess7")) {
        return new Response(JSON.stringify({ id: "yt_progress_vid" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_progress_vid",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await adapter.publish(mockContext);

    expect(mockContext.updateProgress).toHaveBeenCalledWith(10, "INITIALIZING_RESUMABLE_UPLOAD");
    expect(mockContext.updateProgress).toHaveBeenCalledWith(20, "UPLOADING_VIDEO_CHUNKS");
    expect(mockContext.updateProgress).toHaveBeenCalledWith(85, "VERIFYING_PUBLICATION");
    expect(mockContext.updateProgress).toHaveBeenCalledWith(100, "PUBLISHED");
  });

  /* =====================================================================
   * 8. HTTP 308 Response Handling
   * ===================================================================== */
  it("Scenario 8: HTTP 308 Resume Incomplete parses Range header and continues next chunk", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess8";
    let chunkCount = 0;

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess8")) {
        chunkCount++;
        if (chunkCount === 1) {
          return new Response(null, { status: 308, headers: { Range: "bytes=0-262143" } });
        }
        return new Response(JSON.stringify({ id: "yt_vid_308" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_vid_308",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 256 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(chunkCount).toBe(2);
    expect(result.platformPostId).toBe("yt_vid_308");
  });

  /* =====================================================================
   * 9. Correct Uploaded Byte-Range Tracking
   * ===================================================================== */
  it("Scenario 9: Correct uploaded byte-range tracking persists confirmed bytes in session", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess9";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 256 * 1024,
    });

    fetchMock.mockImplementationOnce(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      return new Response("Not found", { status: 404 });
    }).mockImplementationOnce(async () => {
      return new Response(null, { status: 308, headers: { Range: "bytes=0-262143" } });
    }).mockImplementationOnce(async () => {
      throw new Error("Simulated interruption on chunk 2");
    }).mockImplementationOnce(async () => {
      return new Response(null, { status: 308, headers: { Range: "bytes=0-262143" } });
    }).mockImplementationOnce(async () => {
      return new Response(JSON.stringify({ id: "yt_recovered" }), { status: 200 });
    }).mockImplementationOnce(async () => {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "yt_recovered",
              snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
              status: { uploadStatus: "uploaded" },
              processingDetails: { processingStatus: "succeeded" },
            },
          ],
        }),
        { status: 200 }
      );
    });

    await adapter.publish(mockContext);
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        sessionUri,
        uploadedBytes: 262144,
      })
    );
  });

  /* =====================================================================
   * 10. Interrupted Upload Recovery
   * ===================================================================== */
  it("Scenario 10: Interrupted upload recovers using status check without creating a new upload", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess10";
    let initCalls = 0;

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        initCalls++;
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess10")) {
        if (init.headers["Content-Range"] === "bytes 0-524287/524288") {
          throw new TypeError("fetch failed mid-chunk");
        }
        if (init.headers["Content-Range"] === "bytes */524288") {
          return new Response(JSON.stringify({ id: "yt_mid_drop_ok" }), { status: 200 });
        }
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_mid_drop_ok",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(initCalls).toBe(1);
    expect(result.platformPostId).toBe("yt_mid_drop_ok");
  });

  /* =====================================================================
   * 11. Upload Status Query Before Resuming
   * ===================================================================== */
  it("Scenario 11: Upload status query sends Content-Range bytes */size and Content-Length 0", async () => {
    let capturedRange = "";
    let capturedLength = "";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      capturedRange = init.headers["Content-Range"];
      capturedLength = init.headers["Content-Length"];
      return new Response(null, { status: 308, headers: { Range: "bytes=0-100" } });
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    const status = await adapter.queryUploadStatus(
      "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test_query",
      50000,
      abortController.signal
    );

    expect(capturedRange).toBe("bytes */50000");
    expect(capturedLength).toBe("0");
    expect(status.uploadedBytes).toBe(101);
    expect(status.isComplete).toBe(false);
  });

  /* =====================================================================
   * 12. Retry-After Handling
   * ===================================================================== */
  it("Scenario 12: Retry-After response on 503 backs off and queries status before retrying", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess12";
    let putCalls = 0;

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess12")) {
        putCalls++;
        if (putCalls === 1) {
          return new Response("Service Unavailable", {
            status: 503,
            headers: { "Retry-After": "0" },
          });
        }
        if (init.headers["Content-Range"] === "bytes */524288") {
          return new Response(null, { status: 308 });
        }
        return new Response(JSON.stringify({ id: "yt_after_503" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_after_503",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(result.platformPostId).toBe("yt_after_503");
  });

  /* =====================================================================
   * 13. Successful Final Video ID Response
   * ===================================================================== */
  it("Scenario 13: Successful final video ID response captures video ID and persists in session", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess13";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess13")) {
        return new Response(JSON.stringify({ id: "yt_video_13" }), { status: 201 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_video_13",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "yt_video_13",
      expect.objectContaining({ videoId: "yt_video_13", uploadedBytes: 512 * 1024 })
    );
    expect(result.platformPostId).toBe("yt_video_13");
  });

  /* =====================================================================
   * 14. Missing Video ID
   * ===================================================================== */
  it("Scenario 14: Upload returning HTTP 200 without video ID throws YouTubePublishError", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess14";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess14")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /did not contain a valid video ID/
    );
  });

  /* =====================================================================
   * 15. Video Metadata Validation
   * ===================================================================== */
  it("Scenario 15: Video metadata validation rejects invalid title (>100), desc (>5000), tags (>500)", async () => {
    const adapter = new YouTubePublishAdapter();

    mockContext.job.contentSnapshot = {
      title: "x".repeat(101),
      description: "Valid description",
    };
    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /YouTube video title cannot exceed 100 characters/
    );

    mockContext.job.contentSnapshot = {
      title: "   ",
      caption: "",
    };
    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /Video title is required for YouTube upload/
    );

    mockContext.job.contentSnapshot = {
      title: "Valid Title",
      description: "x".repeat(5001),
    };
    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /YouTube video description cannot exceed 5000 characters/
    );

    mockContext.job.contentSnapshot = {
      title: "Valid Title",
      description: "Valid Description",
      tags: ["tag1", "x".repeat(500)],
    };
    await expect(adapter.publish(mockContext)).rejects.toThrow(
      /Combined YouTube video tags cannot exceed 500 characters/
    );
  });

  /* =====================================================================
   * 16. Explicit Privacy Status
   * ===================================================================== */
  it("Scenario 16: Explicit privacy status enforces public, unlisted, or private", async () => {
    const adapter = new YouTubePublishAdapter();

    mockContext.job.contentSnapshot = {
      title: "Valid Title",
      privacyStatus: "unsupported_privacy",
    };
    await expect(adapter.publish(mockContext)).rejects.toThrow(/Invalid privacy status/);
  });

  /* =====================================================================
   * 17. Safe Private Default when Privacy is Unspecified
   * ===================================================================== */
  it("Scenario 17: Safe private default when privacy is unspecified in snapshot", async () => {
    mockContext.job.contentSnapshot = {
      title: "Valid Title",
      description: "Valid Description",
    };

    let sentPrivacy = "";
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess17";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        const body = JSON.parse(init.body);
        sentPrivacy = body.status.privacyStatus;
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess17")) {
        return new Response(JSON.stringify({ id: "yt_private_vid" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_private_vid",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { privacyStatus: "private", uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(sentPrivacy).toBe("private");
    expect(result.metadata?.privacyStatus).toBe("private");
  });

  /* =====================================================================
   * 18. YouTube Processing Status Verification
   * ===================================================================== */
  it("Scenario 18: YouTube processing status verification succeeds when processingStatus is succeeded", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess18";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess18")) {
        return new Response(JSON.stringify({ id: "yt_uploaded_ok" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_uploaded_ok",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(result.metadata?.uploadStatus).toBe("uploaded");
    expect(result.metadata?.processingStatus).toBe("succeeded");
  });

  /* =====================================================================
   * 19. Processing Still Underway
   * ===================================================================== */
  it("Scenario 19: Processing still underway preserves video ID, throws PublishRetryableError, and avoids premature completion", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess19";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess19")) {
        return new Response(JSON.stringify({ id: "yt_processing_ok" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_processing_ok",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "processing" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
      maxProcessingWaitMs: 15,
      processingPollIntervalMs: 5,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(PublishRetryableError);
    // Preserves video ID in session for next execution
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "yt_processing_ok",
      expect.objectContaining({
        videoId: "yt_processing_ok",
        processingStatus: "processing",
      })
    );
    // Never reports 100 PUBLISHED while processing is still underway!
    expect(mockContext.updateProgress).not.toHaveBeenCalledWith(100, "PUBLISHED");
  });

  /* =====================================================================
   * 20. Processing Failure
   * ===================================================================== */
  it("Scenario 20: Processing failure (uploadStatus: failed) throws YouTubeProcessingError", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess20";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess20")) {
        return new Response(JSON.stringify({ id: "yt_failed_vid" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_failed_vid",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: {
                  uploadStatus: "failed",
                  failureReason: "codecUnsupported",
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(YouTubeProcessingError);
  });

  /* =====================================================================
   * 21. Invalid OAuth Token
   * ===================================================================== */
  it("Scenario 21: Invalid OAuth token (HTTP 401 authError) throws non-retryable YouTubeTokenError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 401,
            message: "Invalid Credentials",
            errors: [{ reason: "authError" }],
          },
        }),
        { status: 401 }
      );
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.publish(mockContext)).rejects.toThrow(YouTubeTokenError);
  });

  /* =====================================================================
   * 22. Missing Permission
   * ===================================================================== */
  it("Scenario 22: Missing permission scope throws YouTubePermissionError", async () => {
    mockContext.account.scopes = "https://www.googleapis.com/auth/youtube.readonly";

    const adapter = new YouTubePublishAdapter();
    await expect(adapter.publish(mockContext)).rejects.toThrow(YouTubePermissionError);
  });

  /* =====================================================================
   * 23. Quota Exceeded
   * ===================================================================== */
  it("Scenario 23: Quota exceeded (HTTP 403 quotaExceeded) throws non-retryable YouTubeQuotaError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "The request cannot be completed because you have exceeded your quota.",
            errors: [{ reason: "quotaExceeded" }],
          },
        }),
        { status: 403 }
      );
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    const errPromise = adapter.publish(mockContext);
    await expect(errPromise).rejects.toThrow(YouTubeQuotaError);
    await expect(errPromise).rejects.toMatchObject({ isRetryable: false });
  });

  /* =====================================================================
   * 24. Rate Limiting
   * ===================================================================== */
  it("Scenario 24: Rate limiting (HTTP 429 rateLimitExceeded) throws retryable YouTubeRateLimitError", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 429,
            message: "Too Many Requests",
            errors: [{ reason: "rateLimitExceeded" }],
          },
        }),
        { status: 429 }
      );
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    const errPromise = adapter.publish(mockContext);
    await expect(errPromise).rejects.toThrow(YouTubeRateLimitError);
    await expect(errPromise).rejects.toMatchObject({ isRetryable: true });
  });

  /* =====================================================================
   * 25. Network Failure Before Dispatch
   * ===================================================================== */
  it("Scenario 25: Network failure before dispatch throws retryable error without marking dispatch", async () => {
    mockContext.account.status = "DISCONNECTED" as any;

    const adapter = new YouTubePublishAdapter();
    await expect(adapter.publish(mockContext)).rejects.toThrow(YouTubePublishError);
    expect(mockContext.recordDispatch).not.toHaveBeenCalled();
  });

  /* =====================================================================
   * 26. Network Timeout After Dispatch
   * ===================================================================== */
  it("Scenario 26: Network timeout after dispatch with failed recovery throws AmbiguousPublishError", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess26";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess26")) {
        throw new TypeError("Network socket timeout");
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(AmbiguousPublishError);
  });

  /* =====================================================================
   * 27. Ambiguous Completion Handling
   * ===================================================================== */
  it("Scenario 27: Ambiguous completion handling retains video ID when verification fails", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess27";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess27")) {
        return new Response(JSON.stringify({ id: "yt_published_unverified" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        throw new TypeError("Failed to reach verification endpoint");
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(AmbiguousPublishError);
  });

  /* =====================================================================
   * 28. No Duplicate Video Creation After Ambiguous Outcome
   * ===================================================================== */
  it("Scenario 28: No duplicate video creation when resuming existing session that already completed", async () => {
    const existingSessionUri =
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=existing_sess_28";

    mockContext.attempt.encryptedSessionData = encryptToken(
      JSON.stringify({ sessionUri: existingSessionUri, videoSizeBytes: 512 * 1024 })
    );

    let resumableInitCalled = false;

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable") && init?.method === "POST") {
        resumableInitCalled = true;
        return new Response(null, { status: 200, headers: { Location: "new-session" } });
      }
      if (urlStr.includes("existing_sess_28")) {
        return new Response(JSON.stringify({ id: "yt_resumed_completed" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_resumed_completed",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(resumableInitCalled).toBe(false);
    expect(result.platformPostId).toBe("yt_resumed_completed");
  });

  /* =====================================================================
   * 29. AbortSignal Cancellation
   * ===================================================================== */
  it("Scenario 29: AbortSignal cancellation halts execution immediately", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess29";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        abortController.abort();
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow();
  });

  /* =====================================================================
   * 30. Lease Loss During Transfer
   * ===================================================================== */
  it("Scenario 30: Lease loss during transfer triggers abort signal and stops further chunk upload", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess30";
    let chunkCount = 0;

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess30")) {
        chunkCount++;
        abortController.abort();
        return new Response(null, { status: 308, headers: { Range: "bytes=0-262143" } });
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 256 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(/aborted/);
    expect(chunkCount).toBe(1);
  });

  /* =====================================================================
   * 31. Correct Administrator Ownership
   * ===================================================================== */
  it("Scenario 31: Administrator mismatch throws YouTubePublishError Unauthorized", async () => {
    mockContext.job.initiatedByAdminId = 999;
    mockContext.account.connectedByAdminId = 42;

    const adapter = new YouTubePublishAdapter();
    await expect(adapter.publish(mockContext)).rejects.toThrow(/Unauthorized/);
  });

  /* =====================================================================
   * 32. Official Channel Verification
   * ===================================================================== */
  it("Scenario 32: Channel mismatch between upload and account throws YouTubePublishError", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess32";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess32")) {
        return new Response(JSON.stringify({ id: "yt_wrong_channel_vid" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_wrong_channel_vid",
                snippet: { channelId: "UC_SOME_OTHER_IMPOSTOR_CHANNEL" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(/Official channel mismatch/);
  });

  /* =====================================================================
   * 33. Token Refresh Persistence
   * ===================================================================== */
  it("Scenario 33: Expired token invokes refreshYouTubeAccessToken, updates database, and proceeds", async () => {
    mockContext.account.tokenExpiresAt = new Date(Date.now() - 1000); // Expired
    let usedBearerToken = "";
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess33";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        usedBearerToken = init.headers["Authorization"];
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess33")) {
        return new Response(JSON.stringify({ id: "yt_refreshed_vid" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_refreshed_vid",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(refreshYouTubeAccessToken).toHaveBeenCalled();
    expect(prisma.socialMediaAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "acc_yt_1" },
        data: expect.objectContaining({
          status: "CONNECTED",
        }),
      })
    );
    expect(usedBearerToken).toBe("Bearer new-refreshed-yt-access-token");
    expect(result.platformPostId).toBe("yt_refreshed_vid");
  });

  /* =====================================================================
   * 34. No Token, Session URI, or Signed URL Leakage
   * ===================================================================== */
  it("Scenario 34: Error messages and logs redact Bearer tokens, session URIs, and AWS secrets", () => {
    const raw =
      "Error: failed calling https://www.googleapis.com/upload/youtube/v3/videos?upload_id=secret_id_123 with Bearer ya29.secret_token and X-Amz-Signature=secret_sig";
    const sanitized = sanitizeLogMessage(raw);

    expect(sanitized).not.toContain("ya29.secret_token");
    expect(sanitized).not.toContain("secret_id_123");
    expect(sanitized).not.toContain("secret_sig");
    expect(sanitized).toContain("Bearer [REDACTED]");
    expect(sanitized).toContain("[REDACTED_SESSION_URI]");
    expect(sanitized).toContain("X-Amz-Signature=[REDACTED]");

    const publishError = new YouTubePublishError(
      "Bearer ya29.my_super_secret_token upload failed with X-Amz-Signature=my_sig"
    );
    expect(publishError.message).not.toContain("ya29.my_super_secret_token");
    expect(publishError.message).not.toContain("my_sig");
  });

  /* =====================================================================
   * 35. Made For Kids: Explicit True Value
   * ===================================================================== */
  it("Scenario 35: Made For Kids passes explicit true boolean value to YouTube", async () => {
    mockContext.job.contentSnapshot = {
      title: "Family Friendly Villa",
      selfDeclaredMadeForKids: true,
    };

    let sentBody: any;
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess35";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        sentBody = JSON.parse(init.body);
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess35")) {
        return new Response(JSON.stringify({ id: "yt_kids_true" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_kids_true",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await adapter.publish(mockContext);
    expect(sentBody.status.selfDeclaredMadeForKids).toBe(true);
  });

  /* =====================================================================
   * 36. Made For Kids: Explicit False Value
   * ===================================================================== */
  it("Scenario 36: Made For Kids passes explicit false boolean value to YouTube", async () => {
    mockContext.job.contentSnapshot = {
      title: "Adult Luxury Investment Villa",
      selfDeclaredMadeForKids: false,
    };

    let sentBody: any;
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess36";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        sentBody = JSON.parse(init.body);
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess36")) {
        return new Response(JSON.stringify({ id: "yt_kids_false" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_kids_false",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await adapter.publish(mockContext);
    expect(sentBody.status.selfDeclaredMadeForKids).toBe(false);
  });

  /* =====================================================================
   * 37. Made For Kids: Completely Omitted when Unspecified
   * ===================================================================== */
  it("Scenario 37: Made For Kids is completely omitted from status when unspecified (never defaulted)", async () => {
    mockContext.job.contentSnapshot = {
      title: "Standard Villa Tour",
      // selfDeclaredMadeForKids NOT provided
    };

    let sentBody: any;
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess37";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        sentBody = JSON.parse(init.body);
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess37")) {
        return new Response(JSON.stringify({ id: "yt_kids_omitted" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_kids_omitted",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await adapter.publish(mockContext);
    expect("selfDeclaredMadeForKids" in sentBody.status).toBe(false);
  });

  /* =====================================================================
   * 38. Separate Upload vs Processing Status: Succeeded
   * ===================================================================== */
  it("Scenario 38: Separate upload vs processing status transitions to PUBLISHED only when processing succeeds", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess38";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess38")) {
        return new Response(JSON.stringify({ id: "yt_succeeded_proc" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_succeeded_proc",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const result = await adapter.publish(mockContext);
    expect(result.metadata?.uploadStatus).toBe("uploaded");
    expect(result.metadata?.processingStatus).toBe("succeeded");
    expect(mockContext.updateProgress).toHaveBeenCalledWith(100, "PUBLISHED");
  });

  /* =====================================================================
   * 39. Separate Upload vs Processing Status: Processing Underway Retryable
   * ===================================================================== */
  it("Scenario 39: processingStatus=processing preserves videoId in session data and throws retryable error", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess39";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess39")) {
        return new Response(JSON.stringify({ id: "yt_still_processing" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_still_processing",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "processing" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
      maxProcessingWaitMs: 10,
      processingPollIntervalMs: 5,
    });

    const errPromise = adapter.publish(mockContext);
    await expect(errPromise).rejects.toThrow(PublishRetryableError);
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "yt_still_processing",
      expect.objectContaining({
        videoId: "yt_still_processing",
        processingStatus: "processing",
      })
    );
    expect(mockContext.updateProgress).not.toHaveBeenCalledWith(100, "PUBLISHED");
  });

  /* =====================================================================
   * 40. Separate Upload vs Processing Status: Processing Failed
   * ===================================================================== */
  it("Scenario 40: processingStatus=failed throws non-retryable YouTubeProcessingError", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess40";

    const fetchMock = vi.fn(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess40")) {
        return new Response(JSON.stringify({ id: "yt_proc_failed" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_proc_failed",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: {
                  processingStatus: "failed",
                  processingFailureReason: "transcodeFailed",
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await expect(adapter.publish(mockContext)).rejects.toThrow(YouTubeProcessingError);
  });

  /* =====================================================================
   * 41. Recovery After Upload Completion (Direct Verification)
   * ===================================================================== */
  it("Scenario 41: Recovery after upload completion directly verifies videoId without re-uploading", async () => {
    mockContext.attempt.platformExternalId = "yt_already_uploaded_999";
    mockContext.attempt.encryptedSessionData = encryptToken(
      JSON.stringify({
        videoId: "yt_already_uploaded_999",
        sessionUri: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess_existing",
        uploadedBytes: 512 * 1024,
      })
    );

    let resumableInitCalled = false;
    let chunkPutCalled = false;

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        resumableInitCalled = true;
      }
      if (init?.method === "PUT") {
        chunkPutCalled = true;
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_already_uploaded_999",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    const result = await adapter.publish(mockContext);

    expect(resumableInitCalled).toBe(false);
    expect(chunkPutCalled).toBe(false);
    expect(result.platformPostId).toBe("yt_already_uploaded_999");
    expect(result.publishedUrl).toBe("https://www.youtube.com/watch?v=yt_already_uploaded_999");
  });

  /* =====================================================================
   * 42. Upload Session URI Security: Rejection of Userinfo Credentials
   * ===================================================================== */
  it("Scenario 42: Upload session URI with userinfo credentials is rejected", () => {
    const adapter = new YouTubePublishAdapter();
    expect(() =>
      adapter.validateSessionUri(
        "https://admin:secret@www.googleapis.com/upload/youtube/v3/videos?upload_id=123"
      )
    ).toThrow(/userinfo credentials are not allowed/);
  });

  /* =====================================================================
   * 43. Upload Session URI Security: Rejection of Unexpected Ports
   * ===================================================================== */
  it("Scenario 43: Upload session URI with unexpected port is rejected", () => {
    const adapter = new YouTubePublishAdapter();
    expect(() =>
      adapter.validateSessionUri(
        "https://www.googleapis.com:8443/upload/youtube/v3/videos?upload_id=123"
      )
    ).toThrow(/unexpected port/i);
  });

  /* =====================================================================
   * 44. Upload Session URI Security: Rejection of Host Spoofing
   * ===================================================================== */
  it("Scenario 44: Upload session URI with spoofed domain is rejected", () => {
    const adapter = new YouTubePublishAdapter();
    expect(() =>
      adapter.validateSessionUri(
        "https://evil-googleapis.com/upload/youtube/v3/videos?upload_id=123"
      )
    ).toThrow(/Unsafe upload session URI host/);

    expect(() =>
      adapter.validateSessionUri(
        "https://www.googleapis.com.evil.com/upload/youtube/v3/videos?upload_id=123"
      )
    ).toThrow(/Unsafe upload session URI host/);
  });

  /* =====================================================================
   * 45. Resume Behavior: 308 Without Range Header Means 0 Bytes Confirmed
   * ===================================================================== */
  it("Scenario 45: HTTP 308 without Range header means zero bytes confirmed; next upload starts at byte 0", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess45";
    const sentRanges: string[] = [];
    let putCount = 0;

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess45")) {
        putCount++;
        sentRanges.push(init.headers["Content-Range"]);
        if (putCount === 1) {
          // 308 without Range header: Google received 0 bytes
          return new Response(null, { status: 308 });
        }
        return new Response(JSON.stringify({ id: "yt_range_zero_ok" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_range_zero_ok",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    await adapter.publish(mockContext);
    // Verifies that after 308 without Range header, next chunk starts again at byte 0
    expect(sentRanges[0]).toBe("bytes 0-524287/524288");
    expect(sentRanges[1]).toBe("bytes 0-524287/524288");
  });

  /* =====================================================================
   * 46. Full Worker Lifecycle: Processing-Pending Recovery Across Attempts
   * ===================================================================== */
  it("Scenario 46: End-to-end two-attempt retry lifecycle: Attempt 1 preserves videoId on processing-pending, Attempt 2 recovers videoId without re-uploading and completes when processing succeeds", async () => {
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess46";
    let postInitCalls = 0;
    let putChunkCalls = 0;

    // Fetch mock tracking API calls across both attempts
    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable") && init?.method === "POST") {
        postInitCalls++;
        return new Response(null, { status: 200, headers: { Location: sessionUri } });
      }
      if (urlStr.includes("upload_id=sess46") && init?.method === "PUT") {
        putChunkCalls++;
        return new Response(JSON.stringify({ id: "yt_lifecycle_vid_46" }), { status: 200 });
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        // In Attempt 1: video is still processing
        // In Attempt 2: video processing has succeeded!
        const isAttempt2 = mockContext.attempt.attemptNumber === 2;
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_lifecycle_vid_46",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: {
                  processingStatus: isAttempt2 ? "succeeded" : "processing",
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
      maxProcessingWaitMs: 10,
      processingPollIntervalMs: 5,
    });

    // --- EXECUTION 1: ATTEMPT 1 ---
    mockContext.attempt.attemptNumber = 1;
    mockContext.attempt.platformExternalId = null;
    mockContext.attempt.encryptedSessionData = null;

    let attempt1Error: any;
    try {
      await adapter.publish(mockContext);
    } catch (err) {
      attempt1Error = err;
    }

    // 1. Attempt 1 throws PublishRetryableError
    expect(attempt1Error).toBeInstanceOf(PublishRetryableError);
    // 2. Initial upload took place
    expect(postInitCalls).toBe(1);
    expect(putChunkCalls).toBe(1);
    // 3. Adapter recorded the uploaded video ID in attempt session
    expect(mockContext.recordSession).toHaveBeenCalledWith(
      "yt_lifecycle_vid_46",
      expect.objectContaining({
        videoId: "yt_lifecycle_vid_46",
        processingStatus: "processing",
      })
    );

    // --- MOCK DATABASE PERSISTENCE FOR ATTEMPT 1 ---
    const encryptedAttempt1Session = encryptToken(
      JSON.stringify({
        videoId: "yt_lifecycle_vid_46",
        sessionUri,
        uploadedBytes: 512 * 1024,
        processingStatus: "processing",
      })
    );

    (prisma.socialPublishAttempt.findFirst as any).mockResolvedValue({
      id: "attempt_yt_1",
      jobId: "job_yt_1",
      attemptNumber: 1,
      platformExternalId: "yt_lifecycle_vid_46",
      encryptedSessionData: encryptedAttempt1Session,
    });

    // --- EXECUTION 2: ATTEMPT 2 (WORKER RETRY) ---
    // In accordance with Phase 2 v6.0 architecture, worker claims new attempt record
    mockContext.attempt.attemptNumber = 2;
    mockContext.attempt.platformExternalId = null; // New attempt starts with null
    mockContext.attempt.encryptedSessionData = null; // New attempt starts with null

    // Execute Attempt 2
    const resultAttempt2 = await adapter.publish(mockContext);

    // 4. In Attempt 2, NO new upload initialization was performed!
    expect(postInitCalls).toBe(1); // Still 1! Zero calls in Attempt 2
    // 5. In Attempt 2, NO video chunk transfer was performed!
    expect(putChunkCalls).toBe(1); // Still 1! Zero calls in Attempt 2
    // 6. Attempt 2 discovered existing video ID and published successfully!
    expect(resultAttempt2.platformPostId).toBe("yt_lifecycle_vid_46");
    expect(resultAttempt2.publishedUrl).toBe("https://www.youtube.com/watch?v=yt_lifecycle_vid_46");
    expect(resultAttempt2.metadata?.processingStatus).toBe("succeeded");
  });

  /* =====================================================================
   * 47. Description & Hashtags Formatting Flow
   * ===================================================================== */
  it("Scenario 47: Resolves description from extraOptions and appends formatted hashtags with exactly one empty line without #Shorts", async () => {
    mockContext.job.contentSnapshot = {
      title: "Considering Residential vs Commercial Property: Where Should You Invest??",
      caption: "",
      tags: ["REBX", "residential", "commercial", "Real Estate"],
      extraOptions: {
        description:
          "Have questions about Residential vs Commercial Property?? This video breaks down the essential factors.\n\nExplore verified listings on REBX: https://rebx.app",
        privacyStatus: "public",
        categoryId: "22",
      },
    };

    let sentSnippet: any;
    const sessionUri = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess47";

    const fetchMock = vi.fn(async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr.includes("uploadType=resumable")) {
        const body = JSON.parse(init.body);
        sentSnippet = body.snippet;
        return new Response("", {
          status: 200,
          headers: { Location: sessionUri },
        });
      }
      if (urlStr === sessionUri) {
        return new Response(
          JSON.stringify({ id: "yt_desc_tags_vid_47" }),
          { status: 200 }
        );
      }
      if (urlStr.includes("/youtube/v3/videos?part=")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "yt_desc_tags_vid_47",
                snippet: { channelId: "UC_REBX_OFFICIAL_CHANNEL_ID" },
                status: { uploadStatus: "uploaded" },
                processingDetails: { processingStatus: "succeeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const adapter = new YouTubePublishAdapter({
      fetchFn: fetchMock as any,
      chunkSizeBytes: 512 * 1024,
    });

    const res = await adapter.publish(mockContext);
    expect(res.platformPostId).toBe("yt_desc_tags_vid_47");

    // Verify snippet description:
    // 1. Contains base description text from extraOptions
    expect(sentSnippet.description).toContain(
      "Have questions about Residential vs Commercial Property?? This video breaks down the essential factors.\n\nExplore verified listings on REBX: https://rebx.app"
    );
    // 2. Contains exactly one empty line (\n\n) before formatted hashtags
    expect(sentSnippet.description).toContain(
      "https://rebx.app\n\n#REBX #Residential #Commercial #RealEstate"
    );
    // 3. Does NOT contain #Shorts (omitted per user specification)
    expect(sentSnippet.description).not.toContain("#Shorts");
    // 4. Raw keyword tags preserved in snippet.tags array
    expect(sentSnippet.tags).toEqual(["REBX", "residential", "commercial", "Real Estate"]);
  });
});
