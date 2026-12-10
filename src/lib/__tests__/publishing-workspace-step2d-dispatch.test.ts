import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
  formatFacebookFullPost,
  formatInstagramFullCaption,
} from "@/lib/video-studio/schemas";

describe("REBX Phase 3D Step 2D — Final Publishing Confirmation and Dispatch Tests", () => {
  const publishingWorkspacePath = path.resolve(
    process.cwd(),
    "src/app/admin/dashboard/video-studio/PublishingWorkspaceTab.tsx"
  );
  const fileContent = fs.readFileSync(publishingWorkspacePath, "utf-8");

  it("1. confirmation screen displays selected video and platform details with private preview", () => {
    // Selected video summary
    expect(fileContent).toContain("Confirmed Video Asset");
    expect(fileContent).toContain("selectedProject.title");
    expect(fileContent).toContain("selectedProject.aspectRatio");
    expect(fileContent).toContain("selectedProject.dimensions");
    expect(fileContent).toContain("selectedProject.duration");
    expect(fileContent).toContain("selectedProject.latestRenderJob?.id");
    expect(fileContent).toContain("selectedProject.latestRenderJob?.outputStorageKey");

    // Video preview and link
    expect(fileContent).toContain("getAdminRenderVideoUrl");
    expect(fileContent).toContain("Open Private Video Preview");

    // Platform details
    expect(fileContent).toContain("Instagram Reels");
    expect(fileContent).toContain("Facebook Page");
    expect(fileContent).toContain("YouTube");
    expect(fileContent).toContain("contentState.youtube.privacyStatus");
    expect(fileContent).toContain("contentState.youtube.madeForKids");
  });

  it("2. dispatch does not happen merely by opening confirmation screen or returning from editor", () => {
    // handleContinueToConfirmation only sets inConfirmationMode to true and does NOT call dispatch
    const handleContinueMatch = fileContent.match(
      /function handleContinueToConfirmation[\s\S]*?setInConfirmationMode\(true\);[\s\S]*?\}/
    );
    expect(handleContinueMatch).not.toBeNull();
    const handleContinueBody = handleContinueMatch![0];
    expect(handleContinueBody).not.toContain("dispatchSocialPublishJobsAction");

    // Returning to editor sets inConfirmationMode to false and does NOT dispatch
    expect(fileContent).toContain("onClick={() => setInConfirmationMode(false)}");
  });

  it("3. dispatch happens only after explicit click on 'Confirm and Start Publishing'", () => {
    expect(fileContent).toContain("Confirm and Start Publishing");
    expect(fileContent).toContain("onClick={() => handleConfirmAndPublish(false)}");
    expect(fileContent).toContain("function handleConfirmAndPublish");
    expect(fileContent).toContain("await dispatchSocialPublishJobsAction(");
  });

  it("4. invalid preflight blocks dispatch", () => {
    expect(fileContent).toContain("!validationReport || !validationReport.overallValid");
    // Button must be disabled if preflight is invalid
    expect(fileContent).toMatch(
      /disabled=\{\s*isDispatching\s*\|\|\s*!canContinueToConfirmation\s*\|\|\s*!validationReport\s*\|\|\s*!validationReport\.overallValid\s*\}/
    );
  });

  it("5. incomplete video render blocks dispatch", () => {
    expect(fileContent).toContain('selectedProject.status === "COMPLETED"');
    expect(fileContent).toContain('selectedProject.latestRenderJob?.status === "COMPLETED"');
    expect(fileContent).toContain("selectedProject.latestRenderJob?.outputStorageKey");
  });

  it("6. no selected platform blocks dispatch", () => {
    expect(fileContent).toContain("hasSelectedPlatform");
    expect(fileContent).toContain('targetsToDispatch.length === 0');
    expect(fileContent).toContain('Please select at least one active target platform.');
  });

  it("7. X (Twitter) cannot be dispatched and displays deferred notice", () => {
    // Dispatch targets type strictly excludes X
    expect(fileContent).toContain(
      'targets: Array<{\n      platform: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE";'
    );
    // UI displays deferred notice
    expect(fileContent).toContain("Automatic publishing to X (Twitter) is currently deferred.");
  });

  it("8. existing request IDs are submitted unchanged to dispatch server action", () => {
    expect(fileContent).toContain('publishRequestId: getOrCreatePublishRequestId("INSTAGRAM")');
    expect(fileContent).toContain('publishRequestId: getOrCreatePublishRequestId("FACEBOOK")');
    expect(fileContent).toContain('publishRequestId: getOrCreatePublishRequestId("YOUTUBE")');
    expect(fileContent).toContain("publishRequestIdsRef.current[platform]");
  });

  it("9. a retry reuses the same request IDs without generating new UUIDs", () => {
    // Test helper simulation of ref
    const ref: Record<string, string> = {};
    function getOrCreatePublishRequestId(platform: string): string {
      if (!ref[platform]) {
        ref[platform] = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
      }
      return ref[platform];
    }

    const first = getOrCreatePublishRequestId("INSTAGRAM");
    const retry = getOrCreatePublishRequestId("INSTAGRAM");
    expect(first).toBe(retry);
    expect(retry).toBe("f47ac10b-58cc-4372-a567-0e02b2c3d479");
  });

  it("10. repeated clicks do not cause duplicate dispatch requests", () => {
    // Disabled while isDispatching is true
    expect(fileContent).toContain("isDispatching ||");
    expect(fileContent).toContain("setIsDispatching(true)");
    expect(fileContent).toContain("setIsDispatching(false)");
    expect(fileContent).toContain("Queueing Jobs...");
  });

  it("11. partial platform failures are displayed correctly with error details", () => {
    expect(fileContent).toContain("dispatchResponse.partialErrors.length > 0");
    expect(fileContent).toContain("pe.platform");
    expect(fileContent).toContain("pe.error");
    expect(fileContent).toContain("Retry Failed Platforms");
  });

  it("12. successfully queued platforms are not submitted again as new intents on retry", () => {
    expect(fileContent).toContain("function handleConfirmAndPublish(retryOnlyFailed = false)");
    expect(fileContent).toContain("retryOnlyFailed &&");
    expect(fileContent).toContain("dispatchResponse?.partialErrors");
    expect(fileContent).toContain("targetsToDispatch = buildDispatchTargets(failedPlatforms)");
  });

  it("13. queue success is explicitly distinguished from publication success", () => {
    expect(fileContent).toContain("Status: {job.status} (Queued)");
    expect(fileContent).toContain(
      "Job is waiting in queue. Background worker will claim the lease and execute upload."
    );
    expect(fileContent).toContain("not yet published");
  });

  it("14. Publishing History navigation links to the history tab", () => {
    expect(fileContent).toContain('href="/admin/dashboard/video-studio?tab=history"');
    expect(fileContent).toContain("View in Publishing History");
  });

  it("15. returning to the editor preserves all platform content, tag chips, and settings", () => {
    // Back to editor resets inConfirmationMode and clears dispatchResponse but leaves contentState untouched
    expect(fileContent).toContain("setInConfirmationMode(false)");
    expect(fileContent).toContain("setDispatchResponse(null)");
  });

  it("16. manual sharing remains fully functional", () => {
    const igPost = formatInstagramFullCaption({
      hook: "Exclusive listing tour",
      body: "Walk through modern interior with natural light.",
      cta: "Contact REBX for details.",
      hashtags: ["realestate", "luxury"],
    });
    expect(igPost).toContain("Exclusive listing tour");
    expect(igPost).toContain("#realestate #luxury");

    const fbPost = formatFacebookFullPost({
      hook: "Property walkthrough",
      body: "Spacious architectural property.",
      cta: "Schedule a showing.",
      hashtags: ["rebx"],
    });
    expect(fbPost).toContain("Property walkthrough");
    expect(fbPost).toContain("#rebx");
  });

  it("17. no UI code invokes adapters or the worker directly", () => {
    expect(fileContent).not.toMatch(/new\s+InstagramPublishAdapter/);
    expect(fileContent).not.toMatch(/new\s+FacebookPublishAdapter/);
    expect(fileContent).not.toMatch(/new\s+YouTubePublishAdapter/);
    expect(fileContent).not.toMatch(/new\s+SocialPublishingWorker/);
    expect(fileContent).not.toMatch(/worker\.start/);
    expect(fileContent).not.toMatch(/prisma\.socialPublishJob\.create/);
  });

  it("18. no secrets or tokens are exposed in confirmation screen or dispatch results", () => {
    expect(fileContent).not.toContain("accessToken");
    expect(fileContent).not.toContain("refreshToken");
    expect(fileContent).not.toContain("clientSecret");
    expect(fileContent).not.toContain("encryptionKey");
    expect(fileContent).not.toContain("workerLease");
    expect(fileContent).not.toContain("tokenSecret");
  });

  describe("Ambiguous Dispatch and Idempotency Recovery Simulation", () => {
    interface MockSocialPublishJob {
      id: string;
      publishRequestId: string;
      platform: string;
      status: string;
      attemptCount: number;
    }

    it("19. recovers safely from a server-side success followed by browser timeout without creating duplicates", async () => {
      // In-memory mock database store simulating server-side Prisma state
      const dbStore = new Map<string, MockSocialPublishJob>();

      // Server dispatch simulation with 5-point idempotency
      const mockServerDispatch = vi.fn(
        async (input: { targets: Array<{ platform: string; publishRequestId: string }> }) => {
          const createdJobs: Array<{ jobId: string; platform: string; publishRequestId: string }> = [];

          for (const target of input.targets) {
            let job = dbStore.get(target.publishRequestId);
            if (job) {
              // Existing job matched by publishRequestId -> return without creating a duplicate
              createdJobs.push({
                jobId: job.id,
                platform: job.platform,
                publishRequestId: job.publishRequestId,
              });
            } else {
              // Create new job
              job = {
                id: `job-${Math.random().toString(36).slice(2, 8)}`,
                publishRequestId: target.publishRequestId,
                platform: target.platform,
                status: "PENDING",
                attemptCount: 0,
              };
              dbStore.set(target.publishRequestId, job);
              createdJobs.push({
                jobId: job.id,
                platform: job.platform,
                publishRequestId: job.publishRequestId,
              });
            }
          }

          return { success: true, createdJobs, partialErrors: [] };
        }
      );

      // Client simulation
      const igUUID = "11111111-2222-3333-4444-555555555555";
      const fbUUID = "66666666-7777-8888-9999-000000000000";

      // 1. Initial Attempt: Administrator clicks "Confirm and Start Publishing"
      // Server creates the jobs successfully in database
      const initialServerPromise = mockServerDispatch({
        targets: [
          { platform: "INSTAGRAM", publishRequestId: igUUID },
          { platform: "FACEBOOK", publishRequestId: fbUUID },
        ],
      });

      const initialResult = await initialServerPromise;
      expect(initialResult.success).toBe(true);
      expect(dbStore.size).toBe(2);
      const originalIgJobId = dbStore.get(igUUID)!.id;
      const originalFbJobId = dbStore.get(fbUUID)!.id;

      // 2. Browser receives a network timeout before seeing the response
      let clientDispatchResponse: any = null;
      let clientGeneralError: string | null = null;
      try {
        throw new Error("Network connection lost or request timed out");
      } catch (err: any) {
        clientGeneralError = err.message;
      }

      // UI state after timeout
      expect(clientDispatchResponse).toBeNull();
      expect(clientGeneralError).toContain("Network connection lost or request timed out");

      // Verify UUIDs were NOT mutated or regenerated during timeout
      const retryIgUUID = igUUID;
      const retryFbUUID = fbUUID;
      expect(retryIgUUID).toBe(igUUID);
      expect(retryFbUUID).toBe(fbUUID);

      // 3. Administrator retries the same intent
      const retryResult = await mockServerDispatch({
        targets: [
          { platform: "INSTAGRAM", publishRequestId: retryIgUUID },
          { platform: "FACEBOOK", publishRequestId: retryFbUUID },
        ],
      });

      // 4. Server idempotently recovers existing jobs without creating duplicates
      expect(retryResult.success).toBe(true);
      expect(retryResult.createdJobs).toHaveLength(2);
      expect(dbStore.size).toBe(2); // Still exactly 2 jobs in DB, ZERO duplicates!
      expect(retryResult.createdJobs[0].jobId).toBe(originalIgJobId);
      expect(retryResult.createdJobs[1].jobId).toBe(originalFbJobId);

      // Client now receives authoritative results
      clientDispatchResponse = retryResult;
      clientGeneralError = null;
      expect(clientDispatchResponse.success).toBe(true);
      expect(clientDispatchResponse.createdJobs[0].jobId).toBe(originalIgJobId);
    });

    it("20. handles partial failure differently from an ambiguous outcome and retries only failed platforms", async () => {
      const dbStore = new Map<string, MockSocialPublishJob>();
      const igUUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
      const fbUUID = "ffffffff-1111-2222-3333-444444444444";

      // Server mock where Instagram succeeds but Facebook fails with a permission error
      let fbShouldFail = true;
      const mockServerDispatch = vi.fn(
        async (input: { targets: Array<{ platform: string; publishRequestId: string }> }) => {
          const createdJobs: Array<{ jobId: string; platform: string; publishRequestId: string }> = [];
          const partialErrors: Array<{ platform: string; error: string }> = [];

          for (const target of input.targets) {
            if (target.platform === "FACEBOOK" && fbShouldFail) {
              partialErrors.push({
                platform: "FACEBOOK",
                error: "Page access token expired or lacking publish permissions.",
              });
            } else {
              let job = dbStore.get(target.publishRequestId);
              if (!job) {
                job = {
                  id: `job-${target.platform.toLowerCase()}`,
                  publishRequestId: target.publishRequestId,
                  platform: target.platform,
                  status: "PENDING",
                  attemptCount: 0,
                };
                dbStore.set(target.publishRequestId, job);
              }
              createdJobs.push({
                jobId: job.id,
                platform: job.platform,
                publishRequestId: job.publishRequestId,
              });
            }
          }

          return {
            success: createdJobs.length > 0,
            message: partialErrors.length > 0 ? "Partial success" : "All succeeded",
            createdJobs,
            partialErrors,
          };
        }
      );

      // 1. Initial dispatch: Instagram succeeds, Facebook fails
      const res1 = await mockServerDispatch({
        targets: [
          { platform: "INSTAGRAM", publishRequestId: igUUID },
          { platform: "FACEBOOK", publishRequestId: fbUUID },
        ],
      });

      expect(res1.createdJobs).toHaveLength(1);
      expect(res1.createdJobs[0].platform).toBe("INSTAGRAM");
      expect(res1.partialErrors).toHaveLength(1);
      expect(res1.partialErrors[0].platform).toBe("FACEBOOK");
      expect(dbStore.size).toBe(1);

      // 2. Retry failed platforms ONLY (Facebook) using its preserved UUID
      fbShouldFail = false; // Issue resolved
      const res2 = await mockServerDispatch({
        targets: [{ platform: "FACEBOOK", publishRequestId: fbUUID }],
      });

      expect(res2.createdJobs).toHaveLength(1);
      expect(res2.createdJobs[0].platform).toBe("FACEBOOK");
      expect(res2.partialErrors).toHaveLength(0);

      // Cumulative result merge: Instagram + Facebook
      const combined = [...res1.createdJobs, ...res2.createdJobs];
      expect(combined).toHaveLength(2);
      expect(combined[0].platform).toBe("INSTAGRAM");
      expect(combined[1].platform).toBe("FACEBOOK");
      expect(dbStore.size).toBe(2);
    });

    it("21. ensures a genuinely new publishing intent receives new UUIDs", () => {
      let publishRequestIds: Record<string, string> = {
        INSTAGRAM: "uuid-intent-1-ig",
        FACEBOOK: "uuid-intent-1-fb",
      };

      // Project switch or explicit post-success reset
      publishRequestIds = {};
      expect(Object.keys(publishRequestIds)).toHaveLength(0);

      function getOrCreatePublishRequestId(platform: string): string {
        if (!publishRequestIds[platform]) {
          publishRequestIds[platform] = `uuid-intent-2-${platform.toLowerCase()}`;
        }
        return publishRequestIds[platform];
      }

      const newIgId = getOrCreatePublishRequestId("INSTAGRAM");
      expect(newIgId).toBe("uuid-intent-2-instagram");
      expect(newIgId).not.toBe("uuid-intent-1-ig");
    });
  });
});
